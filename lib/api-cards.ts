// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { bookedFinalStatusError } from "@/lib/card-final-status";
import { moveToTrash } from "@/lib/trash";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  accounts,
  boards,
  boardStatuses,
  cardActivity,
  cards,
  priorities,
  users,
  type Board,
  type Card,
  type User,
} from "@/lib/db/schema";
import {
  canAccessBoard,
  canEditBoard,
  canMoveBoardCard,
  getBoardById,
  getBoardMemberUsers,
  lockLiveBoardWriter,
} from "@/lib/authz";
import {
  assigneeActivityDetail,
  deadlineActivityDetail,
} from "@/lib/activity";
import { setCardAssignees } from "@/lib/assignees";
import { maybeArchive } from "@/lib/archive";
import { applyStatusTriggerAssignments } from "@/lib/trigger-assignments";
import { syncLoanFromCard } from "@/lib/inventory-loans";
import { assignCardNumberTx } from "@/lib/numbering";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import { API_FIELD_TO_KEY, getVisibleFieldKeys } from "@/lib/board-fields";
import { generateToken, isTokenConflict } from "@/lib/token";
import { doneSinceForStatus } from "@/lib/done-archive";
import { budgetPositionsInputSchema } from "@/lib/card-budget";
import { limitArrayLength } from "@/lib/zod-limits";
import { BudgetCardMovedError, BudgetValidationError, guardBudgetCardUpdate, writeBudgetPositions } from "@/lib/card-budget-db";
import { CardFrozenError } from "@/lib/card-freeze";
import { isPortalCard, lockedSubmissionKeys, PORTAL_SUBMISSION_API_KEYS, PORTAL_SUBMISSION_LOCKED_MESSAGE } from "@/lib/application-portal/locked-fields";

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
/** Echtes Kalenderdatum (nicht nur Format) — weist z. B. 2026-99-99 ab. */
function isValidApiDate(s: string): boolean {
  if (!dateRe.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const date = z
  .string()
  .refine(isValidApiDate, "Datum muss ein gültiges Datum (YYYY-MM-DD) sein")
  .nullish();

/**
 * Eingangsbereinigung der freien Texte (`lib/text.ts`) als zod-`preprocess` —
 * dieselbe Grenze wie im öffentlichen Formular und in `saveCardAction`.
 *
 * WARUM ÜBERHAUPT: NUL lehnt PostgreSQL ab. Ein `notes: "a\u0000b"` lief bis in
 * den UPDATE durch und ließ den Handler mit einem Datenbankfehler abbrechen —
 * der Client bekam einen 500er statt einer Validierungsmeldung. TAB/CR sprengen
 * zusätzlich den WinAnsi-Encoder der PDF-Eingangsbestätigung.
 *
 * WARUM TYP-ERHALTEND: Nicht-Strings werden UNVERÄNDERT durchgereicht, damit
 * `z.string()` sie mit einer klaren Meldung abweist. Würde hier stumpf
 * bereinigt, machte die API aus `applicant: 42` still einen leeren String und
 * antwortete mit 200 — obwohl die OpenAPI-Spezifikation `string` zusichert.
 */
const singleLineInput = (v: unknown): unknown =>
  typeof v === "string" ? sanitizeSingleLine(v) : v;
const multiLineInput = (v: unknown): unknown =>
  typeof v === "string" ? sanitizeMultiLine(v) : v;

/** Schreibbare Kartenfelder über die API (POST/PATCH). */
export const cardWriteSchema = z
  .object({
    // Einzeilig bereinigt (NUL, TAB, CR) — dieselbe Eingangsgrenze wie beim
    // öffentlichen Formular, damit die PDF-Bestätigung nicht an intern
    // eingefügten Steuerzeichen scheitert. Die Längengrenzen greifen NACH der
    // Bereinigung, also auf dem Wert, der tatsächlich gespeichert wird.
    title: z.preprocess(singleLineInput, z.string().min(1).max(200)).optional(),
    budgetPositions: budgetPositionsInputSchema.optional(),
    budgetRevision: z.number().int().min(0).max(2147483647).optional(),
    applicant: z.preprocess(singleLineInput, z.string().max(200)).nullish(),
    // 60 = kanonische Länge des Haushaltstitels (Matching-Schlüssel der
    // Finanzübersicht, wie Web-UI und Plan-Editor). Vorher erlaubte das Schema
    // 200 Zeichen und buildCardValues kürzte still auf 60 — der Client bekam
    // 200 OK, gespeichert war aber etwas anderes.
    budgetTitle: z.preprocess(singleLineInput, z.string().max(60)).nullish(),
    number: z.preprocess(singleLineInput, z.string().max(100)).nullish(),
    statusId: z.number().int().positive().max(2147483647).optional(),
    position: z.number().int().min(0).max(2147483647).optional(),
    priorityId: z.number().int().positive().max(2147483647).nullish(),
    accountId: z.number().int().positive().max(2147483647).nullish(),
    assigneeUserIds: limitArrayLength(z.array(z.number().int().positive().max(2147483647)).max(50), 50).optional(),
    creatorUserId: z.number().int().positive().max(2147483647).nullish(),
    deadline: date,
    meeting: date,
    decisionRef: z.preprocess(singleLineInput, z.string().max(200)).nullish(),
    instructionDate: date,
    transferDate: date,
    requestedAmountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS).nullish(),
    approvedAmountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS).nullish(),
    actualAmountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS).nullish(),
    // Mehrzeilig: innere Umbrüche sind Inhalt und bleiben erhalten.
    notes: z.preprocess(multiLineInput, z.string().max(20000)).nullish(),
    applicantNote: z
      .preprocess(multiLineInput, z.string().max(20000))
      .nullish(),
    // true = archivieren (ausblenden), false = wiederherstellen.
    archived: z.boolean().optional(),
  })
  .strict();

export type CardWriteInput = z.infer<typeof cardWriteSchema>;

export type ApiResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; error: string };

const fail = (status: number, error: string): ApiResult<never> => ({
  ok: false,
  status,
  error,
});

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type CardColumns = Partial<typeof cards.$inferInsert>;

/** Erste Eingabe, deren Kartenfeld am Board ausgeblendet ist (API-Name), sonst null. */
function hiddenInputField(input: CardWriteInput, visible: ReadonlySet<string>): string | null {
  for (const [inputKey, fieldKey] of Object.entries(API_FIELD_TO_KEY))
    if (inputKey in input && !visible.has(fieldKey)) return inputKey;
  return null;
}

/** Im Schreibvorgang (unter den Sperren) festgestellter Ablehnungsgrund. */
class CardWriteRejected extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/**
 * Unter der Boardsperre (FOR SHARE, serialisiert mit der Feldkonfiguration) erneut:
 * ausgeblendete Felder und für das Board freigegebene Konten. Die Vorprüfung in
 * buildCardValues lief ohne Sperre.
 */
async function recheckFieldsAndAccount(tx: Tx, board: Board, input: CardWriteInput, accountId: number | null | undefined, currentAccountId: number | null): Promise<Set<string>> {
  const visible = await getVisibleFieldKeys(board.id, tx);
  const hidden = hiddenInputField(input, visible);
  if (hidden) throw new CardWriteRejected(400, `Feld '${hidden}' ist auf diesem Board nicht aktiviert.`);
  // Auf Antragsboards wird das Sitzungsdatum ausschließlich über Sitzungsverknüpfungen gepflegt (wie Web-UI).
  if ("meeting" in input && board.isApplicationBoard) {
    throw new CardWriteRejected(400, "Das Sitzungsdatum auf Antragsboards wird über die Sitzungsverknüpfung verwaltet.");
  }
  if (accountId != null && accountId !== currentAccountId) {
    const [a] = await tx.select({ id: accounts.id }).from(accounts).where(trashAnd(activeRows.accounts, eq(accounts.id, accountId))).limit(1);
    const allowed = await boardAllowedAccountIds(board, tx);
    if (!a || (allowed !== null && !allowed.includes(accountId))) throw new CardWriteRejected(400, `accountId ${accountId} ist für dieses Board nicht freigegeben.`);
  }
  return visible;
}

/**
 * Validiert die referenziellen Felder (Status/Priorität/Konto/Nutzer) und baut
 * ein Spalten-Objekt für die angegebenen Felder. Schreibt nichts.
 */
async function buildCardValues(
  board: Board,
  input: CardWriteInput,
  memberIds: Set<number>,
  currentAccountId: number | null = null,
): Promise<ApiResult<{ value: CardColumns; assigneeUserIds?: number[] }>> {
  // Nur am Board AKTIVIERTE optionale Felder dürfen geschrieben werden — sonst
  // erlaubte die API mehr als die Web-UI (die deaktivierte Felder ausblendet
  // und serverseitig ignoriert). Titel/Status/Position sind Kern-Operationen.
  const visible = await getVisibleFieldKeys(board.id);
  const hidden = hiddenInputField(input, visible);
  if (hidden) return fail(400, `Feld '${hidden}' ist auf diesem Board nicht aktiviert.`);
  if ("meeting" in input && board.isApplicationBoard) {
    return fail(400, "Das Sitzungsdatum auf Antragsboards wird über die Sitzungsverknüpfung verwaltet.");
  }

  const v: CardColumns = {};

  if ("title" in input && input.title) v.title = input.title.trim().slice(0, 200);
  if ("applicant" in input)
    v.applicant = input.applicant ? String(input.applicant).slice(0, 200) : "";
  if ("budgetTitle" in input)
    v.budgetTitle = input.budgetTitle
      ? String(input.budgetTitle).slice(0, 60) // wie Plan-haushaltstitel (Matching-Schlüssel)
      : null;
  if ("number" in input)
    v.number =
      input.number && input.number.trim() ? input.number.trim().slice(0, 100) : null;
  if ("deadline" in input) v.deadline = input.deadline ?? null;
  if ("meeting" in input) v.meeting = input.meeting ?? null;
  if ("decisionRef" in input)
    v.decisionRef = input.decisionRef ? String(input.decisionRef).slice(0, 200) : null;
  if ("instructionDate" in input) v.instructionDate = input.instructionDate ?? null;
  if ("transferDate" in input) v.transferDate = input.transferDate ?? null;
  if ("requestedAmountCents" in input)
    v.requestedAmount = input.requestedAmountCents ?? null;
  if ("approvedAmountCents" in input)
    v.approvedAmount = input.approvedAmountCents ?? null;
  if ("actualAmountCents" in input) v.actualAmount = input.actualAmountCents ?? null;
  if ("notes" in input) v.notes = input.notes ?? null;
  if ("applicantNote" in input) v.applicantNote = input.applicantNote ?? null;
  if ("archived" in input) {
    // Das Web kennt KEIN manuelles Archivieren (nur den Done-Spalten-Scheduler).
    // Wiederherstellen (archived=false) wird erst unter Kartensperre auf tatsächlich
    // archivierte Karten normaler Boards angewendet (kein Löschen von doneSince auf aktiven Karten).
    if (input.archived === true) {
      return fail(
        400,
        "Manuelles Archivieren ist nicht möglich (nur Wiederherstellen).",
      );
    }
  }

  if ("statusId" in input && input.statusId != null) {
    const [s] = await db
      .select({ id: boardStatuses.id })
      .from(boardStatuses)
      .where(
        trashAnd(activeRows.boardStatuses, and(
          eq(boardStatuses.id, input.statusId),
          eq(boardStatuses.boardId, board.id),
        )),
      )
      .limit(1);
    if (!s) return fail(400, `statusId ${input.statusId} gehört nicht zu diesem Board.`);
    v.statusId = input.statusId;
  }

  if ("priorityId" in input) {
    if (input.priorityId == null) v.priorityId = null;
    else {
      const [p] = await db
        .select({ id: priorities.id })
        .from(priorities)
        .where(trashAnd(activeRows.priorities, eq(priorities.id, input.priorityId)))
        .limit(1);
      if (!p) return fail(400, `priorityId ${input.priorityId} existiert nicht.`);
      v.priorityId = input.priorityId;
    }
  }

  if ("accountId" in input) {
    if (input.accountId == null) v.accountId = null;
    else {
      // Einheitliche Meldung für fehlende und nicht freigegebene Konten (kein globales Konten-Orakel).
      const [a] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(trashAnd(activeRows.accounts, eq(accounts.id, input.accountId)))
        .limit(1);
      const allowed = input.accountId === currentAccountId ? null : await boardAllowedAccountIds(board);
      if (!a || (allowed !== null && !allowed.includes(input.accountId))) {
        return fail(400, `accountId ${input.accountId} ist für dieses Board nicht freigegeben.`);
      }
      v.accountId = input.accountId;
    }
  }

  let assigneeUserIds: number[] | undefined;
  if ("assigneeUserIds" in input && input.assigneeUserIds) {
    const ids = [...new Set(input.assigneeUserIds)];
    for (const id of ids) {
      if (!memberIds.has(id))
        return fail(400, `assigneeUserId ${id} hat keinen Zugriff auf dieses Board.`);
    }
    assigneeUserIds = ids;
  }

  if ("creatorUserId" in input) {
    if (input.creatorUserId == null) v.creatorUserId = null;
    else if (!memberIds.has(input.creatorUserId))
      return fail(
        400,
        `creatorUserId ${input.creatorUserId} hat keinen Zugriff auf dieses Board.`,
      );
    else v.creatorUserId = input.creatorUserId;
  }

  return { ok: true, value: { value: v, assigneeUserIds } };
}

/**
 * Schreibt die Positionen der Zielspalte neu, sodass `cardId` an Index `index`
 * steht (oder ans Ende, wenn `index` fehlt). Spiegelt die Drag&Drop-Logik.
 */
async function repositionCard(
  tx: Tx,
  boardId: number,
  statusId: number,
  cardId: number,
  index?: number,
): Promise<void> {
  const inCol = await tx
    .select({ id: cards.id })
    .from(cards)
    .where(
      trashAnd(activeRows.cards, and(
        eq(cards.boardId, boardId),
        eq(cards.statusId, statusId),
        isNull(cards.archivedAt), // archivierte Karten nicht mit-renummerieren (wie moveCardAction)
      )),
    )
    .orderBy(asc(cards.position), asc(cards.id));
  const ids = inCol.map((r) => r.id).filter((id) => id !== cardId);
  const idx = index == null ? ids.length : Math.max(0, Math.min(index, ids.length));
  ids.splice(idx, 0, cardId);
  for (let i = 0; i < ids.length; i++) {
    await tx.update(cards).set({ position: i }).where(eq(cards.id, ids[i]));
  }
}

async function freshCard(cardId: number): Promise<Card> {
  const [c] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  return c;
}

/** Karte laden + Board-Zugriff des Nutzers prüfen (404 sonst). */
export async function loadApiCard(
  user: User,
  cardId: number,
): Promise<ApiResult<{ board: Board; card: Card }>> {
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  if (!card) return fail(404, "Karte nicht gefunden.");
  const board = await getBoardById(card.boardId);
  if (!board || !(await canAccessBoard(user, board)))
    return fail(404, "Karte nicht gefunden.");
  return { ok: true, value: { board, card } };
}

export const deleteCardSchema=z.object({confirmation:z.literal("LÖSCHEN")}).strict();

/** Keep the card and its files in the board bin for 30 days. */
export async function deleteCardViaApi(user:User, cardId:number, confirmation:unknown, expectedBoardId:number):Promise<void> {
  await moveToTrash(user,"card",cardId,confirmation,{expectedBoardId});
}

/** Neue Karte über die API anlegen. */
export async function createCardViaApi(
  user: User,
  board: Board,
  input: CardWriteInput,
): Promise<ApiResult<Card>> {
  if (!input.title || !input.title.trim())
    return fail(400, "Feld 'title' ist erforderlich.");
  if (input.budgetPositions && ["budgetTitle", "accountId", "requestedAmountCents", "approvedAmountCents", "actualAmountCents"].some((key) => key in input))
    return fail(400, "Haushaltspositionen und direkte Kartenbeträge/Kontozuordnung dürfen nicht gemeinsam geändert werden.");
  if (input.budgetRevision != null && (!input.budgetPositions || input.budgetRevision !== 0))
    return fail(400, "Beim Anlegen ist budgetRevision nur mit Haushaltspositionen und dem Wert 0 erlaubt.");
  const members = await getBoardMemberUsers(board);
  const built = await buildCardValues(
    board,
    input,
    new Set(members.map((m) => m.id)),
  );
  if (!built.ok) return built;
  const { value: v, assigneeUserIds } = built.value;

  let newId: number | undefined;
  for (let attempt = 0; ; attempt++) {
    try {
      newId = await db.transaction(async (tx) => {
        // Person und Board live unter Sperre: Deaktivierung, Herabstufung oder entzogene
        // Freigabe nach der Prüfung des Aufrufs (langsamer Body) verhindern die Anlage.
        const live = await lockLiveBoardWriter(tx, user.id, board.id);
        if (!live) throw new CardWriteRejected(403, "Nur lesender Board-Zugriff.");
        const visible = await recheckFieldsAndAccount(tx, live.board, input, v.accountId, null);
        // Zielspalte unter FOR SHARE sperren: eine parallele Spaltenlöschung ergibt sauber 400 statt FK-500.
        let targetStatusId: number;
        if (v.statusId != null) {
          const [lockedStatus] = await tx
            .select({ id: boardStatuses.id })
            .from(boardStatuses)
            .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, v.statusId), eq(boardStatuses.boardId, live.board.id))))
            .for("share")
            .limit(1);
          if (!lockedStatus) throw new CardWriteRejected(400, `statusId ${v.statusId} gehört nicht zu diesem Board.`);
          targetStatusId = lockedStatus.id;
        } else {
          const [firstStatus] = await tx
            .select({ id: boardStatuses.id })
            .from(boardStatuses)
            .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, live.board.id)))
            .orderBy(asc(boardStatuses.position))
            .for("share")
            .limit(1);
          if (!firstStatus) throw new CardWriteRejected(400, "Board hat keine Spalten.");
          targetStatusId = firstStatus.id;
        }
        // Standardkonto nur, wenn das Board es (noch) zulässt, und nie neben Haushaltspositionen:
        // Dort gälte ein so gesetztes Kartenkonto sonst als bereits gespeichertes Konto.
        const allowedAccounts = await boardAllowedAccountIds(live.board, tx);
        const defaultAccountId = live.board.defaultAccountId != null && (allowedAccounts === null || allowedAccounts.includes(live.board.defaultAccountId))
          ? live.board.defaultAccountId : null;
        // Position, Zuweisungen und Nummer gehören zur selben Transaktion wie die Anlage.
        const [maxRow] = await tx
          .select({ m: sql<number>`coalesce(max(${cards.position}), -1)` })
          .from(cards)
          .where(trashAnd(activeRows.cards, and(eq(cards.boardId, board.id), eq(cards.statusId, targetStatusId))));
        const position = (maxRow?.m ?? -1) + 1;
        const [c] = await tx
          .insert(cards)
          .values({
            ...v,
            boardId: board.id,
            statusId: targetStatusId,
            title: v.title ?? input.title!.trim().slice(0, 200),
            applicant: v.applicant ?? "",
            token: generateToken(),
            creatorUserId: "creatorUserId" in v ? v.creatorUserId : user.id,
            accountId: input.budgetPositions ? null : "accountId" in v ? v.accountId : defaultAccountId,
            position,
            doneSince: doneSinceForStatus(effectiveDoneStatusId(live.board), targetStatusId, null),
          })
          .returning();
        if (input.budgetPositions) {
          await writeBudgetPositions(tx, c, input.budgetPositions, 0, visible);
        }
        await tx.insert(cardActivity).values({
          cardId: c.id,
          userId: user.id,
          type: "created",
          detail: "Karte erstellt (API)",
        });
        // Gewünschte Einfüge-Position anwenden (Spec: „ohne position am Ende
        // der Spalte" — mit position also an dieser Stelle). Vorher wurde das
        // Feld beim Anlegen stillschweigend ignoriert und die Karte landete
        // trotz 201 immer am Spaltenende.
        if (input.position != null) {
          await repositionCard(tx, board.id, targetStatusId, c.id, input.position);
        }
        if (assigneeUserIds?.length) await setCardAssignees(c.id, assigneeUserIds, tx);
        // Antragsnummer vergeben (falls Board-Nummerierung aktiv).
        await assignCardNumberTx(tx, board.id, c.id);
        return c.id;
      });
      break;
    } catch (e) {
      if (e instanceof BudgetValidationError) return fail(400, e.message);
      if (e instanceof CardWriteRejected) return fail(e.status, e.message);
      if (isTokenConflict(e) && attempt < 5) continue;
      throw e;
    }
  }

  // Archive published trigger statuses; unconfirmed lock columns wait.
  await maybeArchive(newId!);
  return { ok: true, value: await freshCard(newId!) };
}

/** Bestehende Karte über die API ändern / verschieben. */
export async function updateCardViaApi(
  user: User,
  board: Board,
  card: Card,
  input: CardWriteInput,
): Promise<ApiResult<Card>> {
  const fullWrite = await canEditBoard(user, board);
  // Erst die Berechtigung, dann Kartenzustände (Sperre, Portal-Antrag): Ohne Schreibrecht
  // verrät die Antwort nichts über die Karte.
  const statusOnly = Object.keys(input).length === 1 && typeof input.statusId === "number";
  if (!fullWrite && (!statusOnly || !(await canMoveBoardCard(user, board, card, input.statusId!)))) return fail(403, "Nur ausdrücklich erlaubte Statuswechsel sind zulässig.");
  if (card.lockedAt && Object.keys(input).some(key => !["statusId", "position"].includes(key))) return fail(409, new CardFrozenError().message);
  if (card.archivedAt != null && card.lockedAt != null && "statusId" in input && input.statusId != null && input.statusId !== card.statusId) {
    return fail(409, "Diese Karte liegt im Archiv und ist dauerhaft gesperrt.");
  }
  if (input.archived === false && card.archivedAt != null && (board.isApplicationBoard || board.inventoryBoardId != null)) {
    return fail(409, "Auf diesem Board können archivierte Karten nicht wiederhergestellt werden.");
  }
  if (lockedSubmissionKeys(input, PORTAL_SUBMISSION_API_KEYS).length && await isPortalCard(card.id)) return fail(409, PORTAL_SUBMISSION_LOCKED_MESSAGE);
  if ("title" in input && (!input.title || !input.title.trim()))
    return fail(400, "Feld 'title' darf nicht leer sein.");
  if (input.budgetPositions && ["budgetTitle", "accountId", "requestedAmountCents", "approvedAmountCents", "actualAmountCents"].some((k) => k in input)) return fail(400, "Haushaltspositionen und direkte Kartenbeträge/Kontozuordnung dürfen nicht gemeinsam geändert werden.");
  if (input.budgetPositions && input.budgetRevision == null) return fail(400, "budgetRevision ist für Positionsänderungen erforderlich.");
  if (input.budgetRevision != null && !input.budgetPositions) return fail(400, "budgetRevision darf nur gemeinsam mit budgetPositions gesetzt werden.");

  const members = await getBoardMemberUsers(board);
  const built = await buildCardValues(
    board,
    input,
    new Set(members.map((m) => m.id)),
    card.accountId,
  );
  if (!built.ok) return built;
  const { value: builtCols, assigneeUserIds } = built.value;
  const update: CardColumns = { ...builtCols };

  // Statuswechsel erkennen (für Vorprüfung; verbindlich unter Sperre in der Transaktion).
  let requestedStatusId: number | null = null;
  if (update.statusId != null && update.statusId !== card.statusId) {
    const finalError = await bookedFinalStatusError(card.id, board, update.statusId);
    if (finalError) return fail(409, finalError);
    requestedStatusId = update.statusId;
  } else {
    // Gleicher Status: statusId nicht erneut schreiben.
    delete update.statusId;
  }

  const wantsReposition = requestedStatusId != null || "position" in input;
  const wantsUnarchive = input.archived === false;

  if (Object.keys(update).length === 0 && !wantsReposition && !wantsUnarchive && !input.budgetPositions && assigneeUserIds === undefined) {
    return { ok: true, value: card }; // nichts zu tun
  }

  let committedMove: { id: number; name: string } | null = null;
  const hasExplicitFieldUpdate = Object.keys(update).length > 0;
  try { committedMove = await db.transaction(async (tx): Promise<{ id: number; name: string } | null> => {
    // Rechte, Token-Board und Felder wurden für das bisherige Board geprüft: eine zwischenzeitlich
    // (Jahresübertrag) verschobene Karte wird nicht auf ihrem neuen Board geändert. Die
    // Board-Prüfung läuft unter der Kartensperre VOR jeder Zustandsprüfung (keine Hinweise auf
    // Sperre/Modus einer Karte auf einem fremden Board).
    const [locked] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, card.id))).for("update");
    if (!locked) throw new CardWriteRejected(404, "Karte nicht gefunden.");
    if (locked.boardId !== board.id) throw new BudgetCardMovedError();
    // Person und Board live unter Sperre (FOR SHARE): Deaktivierung, Herabstufung oder entzogene
    // Freigabe nach der Prüfung des Aufrufs wirken sofort, und zwar VOR allen Zustandsprüfungen
    // (Sperre, Haushaltsmodus). Ohne Schreibrecht bleibt nur ein erlaubter Bürokraft-Statuswechsel.
    const [liveUser] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    const [liveBoard] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, locked.boardId))).for("share");
    if (!liveUser?.isActive || !liveBoard) throw new CardWriteRejected(403, "Nur lesender Board-Zugriff.");
    if (!(await canEditBoard(liveUser, liveBoard, tx))) {
      if (fullWrite) throw new CardWriteRejected(403, "Nur lesender Board-Zugriff.");
      if (!statusOnly || !(await canMoveBoardCard(liveUser, liveBoard, locked, input.statusId!, tx)) || locked.statusId !== card.statusId) throw new OfficeMoveDenied();
    }
    if (locked.lockedAt && Object.keys(input).some(key => !["statusId", "position"].includes(key))) throw new CardFrozenError();
    const fresh = await guardBudgetCardUpdate(tx, card.id, update, board.id);
    const visible = await recheckFieldsAndAccount(tx, liveBoard, input, update.accountId, fresh.accountId);
    let unarchived = false;
    if (wantsUnarchive && fresh.archivedAt != null) {
      if (liveBoard.isApplicationBoard || liveBoard.inventoryBoardId != null) {
        throw new CardMoveRejected("Auf diesem Board können archivierte Karten nicht wiederhergestellt werden.");
      }
      update.archivedAt = null;
      if (requestedStatusId == null) update.doneSince = null;
      unarchived = true;
    }
    // Zielspalte unter FOR SHARE prüfen und sperren: eine parallele Spaltenlöschung darf die
    // Schutzprüfungen nicht umgehen und keinen FK-500 erzeugen.
    let oldStatusName = "?";
    let move: { id: number; name: string } | null = null;
    if (requestedStatusId != null) {
      if (fresh.archivedAt != null && fresh.lockedAt != null) {
        throw new CardMoveRejected("Diese Karte liegt im Archiv und ist dauerhaft gesperrt.");
      }
      const [targetStatus] = await tx
        .select({ id: boardStatuses.id, name: boardStatuses.name })
        .from(boardStatuses)
        .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, requestedStatusId), eq(boardStatuses.boardId, liveBoard.id))))
        .for("share")
        .limit(1);
      if (!targetStatus) throw new CardWriteRejected(400, `statusId ${requestedStatusId} gehört nicht zu diesem Board.`);
      if (fresh.statusId !== card.statusId) throw new CardMovedConcurrently();
      const finalError = await bookedFinalStatusError(card.id, liveBoard, targetStatus.id, tx);
      if (finalError) throw new CardMoveRejected(finalError);
      const [oldStatus] = await tx
        .select({ name: boardStatuses.name })
        .from(boardStatuses)
        .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.id, fresh.statusId)))
        .limit(1);
      oldStatusName = oldStatus?.name ?? "?";
      // Wie im Web: Statuswechsel einer ungesperrten archivierten Karte aktiviert sie wieder
      // (keine unsichtbare Phantom-Karte in der Zielspalte); Leih-Systemboards bleiben unberührt.
      if (fresh.archivedAt != null && !fresh.lockedAt && liveBoard.inventoryBoardId == null) {
        update.archivedAt = null;
        unarchived = true;
      }
      update.doneSince = doneSinceForStatus(effectiveDoneStatusId(liveBoard), targetStatus.id, unarchived ? null : fresh.doneSince);
      if (!fresh.lockedAt) update.resubmittedAt = null; // Statuswechsel hebt „Nachgereicht" auf
      move = targetStatus;
    }
    if (input.budgetPositions) await writeBudgetPositions(tx, fresh, input.budgetPositions, input.budgetRevision!, visible);
    const hasCardWrite = hasExplicitFieldUpdate || unarchived || move != null;
    if (hasCardWrite) {
      update.updatedAt = new Date();
      await tx.update(cards).set(update).where(eq(cards.id, card.id));
    }
    // Zielspalte aus dem frischen Stand und dem Zustand NACH der Wiederherstellung:
    // Eine kombinierte Wiederherstellung+Positionierung sortiert ein; archivierte Karten nicht.
    const isArchivedAfter = unarchived ? false : fresh.archivedAt != null;
    if (wantsReposition && !isArchivedAfter) {
      await repositionCard(tx, board.id, move?.id ?? fresh.statusId, card.id, input.position);
    }
    if (assigneeUserIds !== undefined) {
      const { added, removed } = await setCardAssignees(card.id, assigneeUserIds, tx);
      const nameOf = (id: number) => members.find(m => m.id === id)?.username ?? "?";
      const detail = assigneeActivityDetail(added.map(nameOf), removed.map(nameOf));
      if (detail) await tx.insert(cardActivity).values({ cardId: card.id, userId: liveUser.id, type: "assignee", detail });
    }
    // Status-, Wiederherstellungs- und Deadline-Aktivität atomar in derselben Transaktion mit den gesperrten Werten.
    if (unarchived && move) {
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: liveUser.id,
        type: "status",
        detail: `Aus dem Archiv wiederhergestellt: ${oldStatusName} → ${move.name}`,
      });
    } else if (unarchived) {
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: liveUser.id,
        type: "status",
        detail: "Aus dem Archiv wiederhergestellt",
      });
    } else if (move) {
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: liveUser.id,
        type: "status",
        detail: `${oldStatusName} → ${move.name}`,
      });
    }
    if ("deadline" in update && (update.deadline ?? null) !== (fresh.deadline ?? null)) {
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: liveUser.id,
        type: "deadline",
        detail: deadlineActivityDetail(fresh.deadline, update.deadline ?? null),
      });
    }
    return move;
  }); } catch (e) {
    if (e instanceof CardFrozenError) return fail(409, e.message);
    if (e instanceof OfficeMoveDenied) return fail(403, "Dieser Statuswechsel ist nicht mehr erlaubt. Bitte neu laden.");
    if (e instanceof CardMovedConcurrently || e instanceof BudgetCardMovedError) return fail(409, "Die Karte wurde zwischenzeitlich verschoben. Bitte neu laden.");
    if (e instanceof CardMoveRejected) return fail(409, e.message);
    if (e instanceof BudgetValidationError) return fail(400, e.message);
    if (e instanceof CardWriteRejected) return fail(e.status, e.message);
    throw e;
  }

  if (committedMove) {
    // Explicit assignments are committed with the move and take precedence.
    if (assigneeUserIds === undefined) await applyStatusTriggerAssignments(card.id, committedMove.id);
    // Nur auf System-/Leihboards den verknüpften Vorgang ableiten.
    if (board.inventoryBoardId != null) {
      await syncLoanFromCard(card.id, committedMove.id);
    }
    await maybeArchive(card.id);
  }

  return { ok: true, value: await freshCard(card.id) };
}

class OfficeMoveDenied extends Error {}
class CardMovedConcurrently extends Error {}
class CardMoveRejected extends Error {}
