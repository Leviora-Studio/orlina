// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { isDbId } from "@/lib/db-id";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";

import { bookedFinalStatusError } from "@/lib/card-final-status";
import { moveToTrash, TrashError } from "@/lib/trash";
import { stageAttachmentTrash } from "@/lib/attachment-trash";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, userActor } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { moveCardAction } from "@/app/intern/board/actions";
import { redirect } from "next/navigation";
import { emailAddressSchema } from "@/lib/email-validation";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { and, eq, isNull, max } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  cards,
  attachments,
  boardStatuses,
  cardComments,
  cardActivity,
  accounts,
  priorities,
} from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import {
  canAccessBoard,
  canEditBoard,
  canManageBoard,
  getBoardById,
  getBoardMemberUsers,
  lockLiveBoardWriter,
} from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { requireMutableCard } from "@/lib/card-freeze";
import {
  AUSWEIS_MIME,
  CARD_FIELD_LABELS,
  PDF_MIME,
  type AttachmentKind,
} from "@/lib/constants";
import { deleteStoredFile, saveAntragFile, validateUploadContent } from "@/lib/attachments";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import { maybeArchive } from "@/lib/archive";
import {
  assigneeActivityDetail,
  deadlineActivityDetail,
  logActivity,
} from "@/lib/activity";
import { setCardAssignees } from "@/lib/assignees";
import { parseEuroToCents } from "@/lib/money";
import { applyStatusTriggerAssignments } from "@/lib/trigger-assignments";
import {
  CARD_ATTACHMENT_FIELD,
  isCardAttachmentVisible,
  isUserManagedAttachment,
  USER_UPLOAD_KINDS,
} from "@/lib/card-attachment-visibility";
import { isPortalApplicationPdf } from "@/lib/application-portal/review";
import { doneSinceForStatus } from "@/lib/done-archive";
import { loanCardMoveError, syncLoanFromCard } from "@/lib/inventory-loans";
import { BudgetValidationError, guardBudgetCardUpdate, writeBudgetPositions, loadBudgetSnapshot } from "@/lib/card-budget-db";
import { AMOUNT_KEYS, BUDGET_FIELDS } from "@/lib/card-budget";
import { isPortalCard, lockedSubmissionKeys, PORTAL_FINANCE_REQUEST_MESSAGE, PORTAL_SUBMISSION_LOCKED_MESSAGE, PORTAL_SUBMISSION_VALUE_KEYS, PortalFinanceRequestError } from "@/lib/application-portal/locked-fields";

export type State = { error?: string; success?: string };

/** Abbruch unter der Kartensperre mit einer Meldung für die Oberfläche. */
class CardWriteRejected extends Error {}
const CARD_GONE = "Die Karte ist nicht mehr verfügbar. Bitte neu laden.";
const WRITE_REVOKED = "Kein Schreibzugriff mehr auf diese Karte. Bitte neu laden.";
const CARD_FROZEN = "Diese Karte ist dauerhaft gesperrt.";
const FIELDS_CHANGED = "Die Kartenfelder des Boards wurden inzwischen geändert. Bitte neu laden.";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Unter der Kartensperre (FOR UPDATE) erneut prüfen, was vor der Transaktion geprüft wurde:
 * Die Karte liegt noch auf demselben Board, die Person darf dort live schreiben (Deaktivierung,
 * Herabstufung, entzogene Freigabe, gesperrtes Board) und die Karte ist nicht dauerhaft gesperrt.
 */
async function lockWritableCard(tx: Tx, userId: number, boardId: number, cardId: number, sessionVersion?: number) {
  const [fresh] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
  if (!fresh) throw new CardWriteRejected(CARD_GONE);
  const live = await lockLiveBoardWriter(tx, userId, fresh.boardId, boardId, sessionVersion);
  if (!live) throw new CardWriteRejected(WRITE_REVOKED);
  if (fresh.lockedAt) throw new CardWriteRejected(CARD_FROZEN);
  return { card: fresh, ...live };
}

/** Die vor der Transaktion gelesene Feldauswahl gilt noch (die Board-Zeile ist FOR SHARE gesperrt). */
async function requireSameVisibleFields(tx: Tx, boardId: number, visible: ReadonlySet<string>) {
  const live = await getVisibleFieldKeys(boardId, tx);
  if (live.size !== visible.size || [...live].some((key) => !visible.has(key))) throw new CardWriteRejected(FIELDS_CHANGED);
}

async function loadCard(cardId: number, write = true) {
  const user = await requireUser();
  // Manipulierte RPC-Argumente (z. B. String statt Int) dürfen keinen
  // pg-Fehler/500 auslösen — wie ein nicht gefundener Datensatz behandeln.
  if (
    !Number.isSafeInteger(cardId) ||
    cardId < 1 ||
    cardId > 2_147_483_647
  ) {
    notFound();
  }
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  if (!card) notFound();
  const board = await getBoardById(card.boardId);
  if (!board || !(await (write ? canEditBoard(user, board) : canAccessBoard(user, board)))) notFound();
  // Leih-Systemboards: Tracking-Karten werden ausschließlich über das Inventar verwaltet
  // (die Kartenansicht leitet dorthin weiter); nur Spaltenwechsel bleiben erlaubt.
  if (write && board.inventoryBoardId != null) notFound();
  if (write && card.lockedAt) throw new Error("Diese Karte ist dauerhaft gesperrt.");
  return { user, board, card };
}

const visibleFields = (boardId: number) => getVisibleFieldKeys(boardId);

const dateRe = /^\d{4}-\d{2}-\d{2}$/;

/** Echtes Datum (nicht nur Format) — weist z. B. 2026-99-99 / 2026-13-01 ab. */
function isValidDate(s: string): boolean {
  if (!dateRe.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export type CardValues = {
  title: string;
  applicant: string;
  submitterEmail: string | null;
  budgetTitle: string | null;
  number: string | null;
  creatorUserId: number | null;
  assigneeUserIds: number[];
  deadline: string | null;
  meeting: string | null;
  eventDate: string | null;
  decisionRef: string | null;
  instructionDate: string | null;
  transferDate: string | null;
  requestedAmount: string | null; // Euro-Eingabe (Rohstring)
  approvedAmount: string | null; // Euro-Eingabe (Rohstring)
  actualAmount: string | null; // Euro-Eingabe (Rohstring)
  priorityId: number | null;
  accountId: number | null;
  notes: string | null;
  applicantNote: string | null;
};

/** Auto-Speichern: nur sichtbare Felder werden übernommen (Titel immer). */
export async function saveCardAction(
  cardId: number,
  values: Partial<CardValues>,
): Promise<{ ok: boolean; error?: string }> {
  const { user, board, card } = await loadCard(cardId);
  const visible = await visibleFields(board.id);
  const update: Partial<typeof cards.$inferInsert> = { updatedAt: new Date() };
  if (lockedSubmissionKeys(values, PORTAL_SUBMISSION_VALUE_KEYS).length && await isPortalCard(card.id))
    return { ok: false, error: PORTAL_SUBMISSION_LOCKED_MESSAGE };

  // Freie Texte laufen — wie REST-API und öffentliches Formular — durch die
  // Eingangsbereinigung (`lib/text.ts`): NUL lehnt PostgreSQL ab (das Auto-
  // Speichern endete sonst in einem generischen Fehler), TAB/CR sprengen den
  // WinAnsi-Encoder der PDF-Bestätigung.
  if (typeof values.title === "string") {
    const t = sanitizeSingleLine(values.title);
    // Leeren Titel ignorieren — jede Karte muss einen Titel behalten.
    if (t) update.title = t.slice(0, 200);
  }
  if (visible.has("applicant") && typeof values.applicant === "string") {
    update.applicant = sanitizeSingleLine(values.applicant).slice(0, 200);
  }
  if (visible.has("submitter_email") && "submitterEmail" in values) {
    const value = values.submitterEmail;
    if (value === null || (typeof value === "string" && !value.trim())) {
      update.submitterEmail = null;
    } else {
      const parsed = emailAddressSchema.safeParse(value);
      if (!parsed.success) return { ok: false, error: "Bitte eine gültige E-Mail-Adresse angeben." };
      update.submitterEmail = parsed.data;
    }
  }
  if (visible.has("budget_title") && "budgetTitle" in values) {
    const v = sanitizeSingleLine(values.budgetTitle);
    // Auf 60 begrenzt wie der Plan-haushaltstitel — sonst könnte ein Karten-
    // Haushaltstitel > 60 Zeichen nie auf eine Planzeile matchen.
    update.budgetTitle = v ? v.slice(0, 60) : null;
  }
  // Die manuelle Antragsnummer verändert den automatischen Zähler nicht; der
  // erhöht sich nur bei der automatischen Vergabe.
  if (visible.has("number") && "number" in values) {
    const v = sanitizeSingleLine(values.number);
    update.number = v ? v.slice(0, 100) : null;
  }

  const members = await getBoardMemberUsers(board);
  const memberIds = new Set(members.map((m) => m.id));
  if (visible.has("creator") && "creatorUserId" in values) {
    const v = values.creatorUserId ?? null;
    update.creatorUserId = isDbId(v) && memberIds.has(v) ? v : null;
  }
  // Zuweisungen (mehrere) liegen in card_assignees, nicht in der cards-Spalte —
  // nach dem Karten-Update separat synchronisieren (s. unten).
  let targetAssignees: number[] | null = null;
  if (visible.has("assignee") && "assigneeUserIds" in values) {
    targetAssignees = Array.isArray(values.assigneeUserIds)
      ? [
          ...new Set(
            values.assigneeUserIds.filter(
              (n) => Number.isInteger(n) && memberIds.has(n),
            ),
          ),
        ]
      : [];
  }
  // Datums-/Betragsfelder: eine NICHT-leere, aber ungültige Eingabe wird NICHT
  // still zu null geschrieben (sonst löscht ein Tippfehler heimlich einen Wert
  // und meldet „Gespeichert"). Stattdessen Fehler zurückgeben — analog zum
  // Finanz-Plan-Editor.
  if (visible.has("deadline") && "deadline" in values) {
    if (values.deadline && !isValidDate(values.deadline))
      return { ok: false, error: "Deadline ist kein gültiges Datum (JJJJ-MM-TT)." };
    update.deadline = values.deadline || null;
  }
  if (visible.has("event_date") && "eventDate" in values) {
    if (values.eventDate && !isValidDate(values.eventDate))
      return { ok: false, error: "Veranstaltungsdatum ist kein gültiges Datum (JJJJ-MM-TT)." };
    update.eventDate = values.eventDate || null;
  }
  if (board.isApplicationBoard && "meeting" in values) return {ok:false,error:"Bitte eine Sitzung aus dem Sitzungsbereich verknüpfen."};
  if (visible.has("meeting") && "meeting" in values) {
    if (values.meeting && !isValidDate(values.meeting))
      return { ok: false, error: "Sitzungsdatum ist kein gültiges Datum (JJJJ-MM-TT)." };
    update.meeting = values.meeting || null;
  }
  if (visible.has("decision_ref") && "decisionRef" in values) {
    const v = sanitizeSingleLine(values.decisionRef);
    update.decisionRef = v ? v.slice(0, 200) : null;
  }
  if (
    visible.has("instruction_date") &&
    "instructionDate" in values
  ) {
    if (values.instructionDate && !isValidDate(values.instructionDate))
      return {
        ok: false,
        error: "Anweisungsdatum ist kein gültiges Datum (JJJJ-MM-TT).",
      };
    update.instructionDate = values.instructionDate || null;
  }
  if (
    visible.has("transfer_date") &&
    "transferDate" in values
  ) {
    if (values.transferDate && !isValidDate(values.transferDate))
      return {
        ok: false,
        error: "Überweisungsdatum ist kein gültiges Datum (JJJJ-MM-TT).",
      };
    update.transferDate = values.transferDate || null;
  }
  if (visible.has("requested_amount") && "requestedAmount" in values) {
    const cents = values.requestedAmount
      ? parseEuroToCents(values.requestedAmount)
      : null;
    if (values.requestedAmount && cents === null)
      return {
        ok: false,
        error: "Beantragter Betrag ist ungültig oder zu groß (max. 20.000.000,00 €).",
      };
    update.requestedAmount = cents;
  }
  if (visible.has("approved_amount") && "approvedAmount" in values) {
    const cents = values.approvedAmount
      ? parseEuroToCents(values.approvedAmount)
      : null;
    if (values.approvedAmount && cents === null)
      return {
        ok: false,
        error: "Genehmigter Betrag ist ungültig oder zu groß (max. 20.000.000,00 €).",
      };
    update.approvedAmount = cents;
  }
  if (visible.has("actual_amount") && "actualAmount" in values) {
    const cents = values.actualAmount
      ? parseEuroToCents(values.actualAmount)
      : null;
    if (values.actualAmount && cents === null)
      return {
        ok: false,
        error: "Tatsächliche Ausgaben sind ungültig oder zu groß (max. 20.000.000,00 €).",
      };
    update.actualAmount = cents;
  }
  if (visible.has("priority") && "priorityId" in values) {
    const v = values.priorityId ?? null;
    if (isDbId(v)) {
      const [p] = await db
        .select({ id: priorities.id })
        .from(priorities)
        .where(trashAnd(activeRows.priorities, eq(priorities.id, v)))
        .limit(1);
      update.priorityId = p ? v : null;
    } else {
      update.priorityId = null;
    }
  }
  let requestedAccountId: number | null | undefined;
  if (visible.has("account") && "accountId" in values) {
    const v = values.accountId ?? null;
    if (v === null) {
      update.accountId = null;
    } else if (isDbId(v)) {
      requestedAccountId = v;
    } else {
      return { ok: false, error: "Bitte nur Konten wählen, die für dieses Board freigegeben sind." };
    }
  }
  if (visible.has("notes") && "notes" in values) {
    // Mehrzeilig: innere Umbrüche bleiben erhalten (sanitizeMultiLine).
    const v = sanitizeMultiLine(values.notes);
    update.notes = v ? v.slice(0, 20000) : null;
  }
  if (visible.has("applicant_note") && "applicantNote" in values) {
    // Öffentlich sichtbarer Hinweis (Statusseite) → gleiche Bereinigung.
    const v = sanitizeMultiLine(values.applicantNote);
    update.applicantNote = v ? v.slice(0, 20000) : null;
  }

  try {
    // Karte, Zuweisungen und Aktivität gemeinsam unter der Kartensperre: Eine inzwischen
    // übertragene oder gesperrte Karte bzw. entzogene Rechte verhindern jede Teiländerung.
    await db.transaction(async (tx) => {
      const { card: fresh, board: liveBoard } = await lockWritableCard(tx, user.id, board.id, card.id, user.sessionVersion);
      await requireSameVisibleFields(tx, liveBoard.id, visible);
      if (requestedAccountId !== undefined) {
        if (requestedAccountId === null || requestedAccountId === fresh.accountId) {
          update.accountId = requestedAccountId;
        } else {
          // Konto-Existenz und Board-Freigabe gemeinsam unter Sperren prüfen und einheitlich
          // ablehnen (kein Existenzorakel für globale Konten-IDs).
          const [acc] = await tx
            .select({ id: accounts.id })
            .from(accounts)
            .where(trashAnd(activeRows.accounts, eq(accounts.id, requestedAccountId)))
            .for("share")
            .limit(1);
          const allowed = await boardAllowedAccountIds(liveBoard, tx);
          if (!acc || (allowed !== null && !allowed.includes(requestedAccountId))) {
            throw new CardWriteRejected("Bitte nur Konten wählen, die für dieses Board freigegeben sind.");
          }
          update.accountId = requestedAccountId;
        }
      }
      await guardBudgetCardUpdate(tx, card.id, update);
      await tx.update(cards).set(update).where(eq(cards.id, card.id));
      if (targetAssignees) {
        const { added, removed } = await setCardAssignees(card.id, targetAssignees, tx);
        const nameOf = (id: number) =>
          members.find((m) => m.id === id)?.username ?? "?";
        const detail = assigneeActivityDetail(added.map(nameOf), removed.map(nameOf));
        if (detail) await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "assignee", detail });
      }
      if ("deadline" in update && (update.deadline ?? null) !== (fresh.deadline ?? null)) {
        await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "deadline", detail: deadlineActivityDetail(fresh.deadline, update.deadline ?? null) });
      }
    });
  } catch (e) {
    if (e instanceof BudgetValidationError || e instanceof CardWriteRejected) return { ok: false, error: e.message };
    throw e;
  }

  revalidatePath(`/intern/card/${card.id}`);
  revalidatePath(`/intern/board/${board.id}`);
  return { ok: true };
}

export async function saveBudgetPositionsAction(cardId: number, rows: unknown, revision: number) {
  const { user, card, board } = await loadCard(cardId);
  if (await isPortalCard(card.id)) return { ok: false as const, error: PORTAL_SUBMISSION_LOCKED_MESSAGE };
  const visible = await visibleFields(board.id);
  try {
    const result = await db.transaction(async (tx) => {
      let fresh: typeof cards.$inferSelect;
      try {
        fresh = (await lockWritableCard(tx, user.id, board.id, card.id, user.sessionVersion)).card;
        await requireSameVisibleFields(tx, board.id, visible);
      } catch (error) {
        throw error instanceof CardWriteRejected ? new BudgetValidationError(error.message) : error;
      }
      return writeBudgetPositions(tx, fresh, rows, revision, visible);
    });
    revalidatePath(`/intern/card/${card.id}`);
    revalidatePath(`/intern/board/${board.id}`);
    return { ok: true as const, ...result,
      rows: result.rows.map((row) => ({ ...row, ...Object.fromEntries(AMOUNT_KEYS.filter((key) => !visible.has(BUDGET_FIELDS[key])).map((key) => [key, null])) })),
      totals: { ...result.totals, ...Object.fromEntries(AMOUNT_KEYS.filter((key) => !visible.has(BUDGET_FIELDS[key])).map((key) => [key, null])) },
    };
  } catch (e) {
    return { ok: false as const, error: e instanceof BudgetValidationError ? e.message : "Haushaltspositionen konnten nicht gespeichert werden. Der Entwurf bleibt erhalten." };
  }
}

export async function getBudgetSnapshotAction(cardId: number) {
  const { board } = await loadCard(cardId, false);
  const visible = await visibleFields(board.id);
  if (!["budget_title", "account"].every((k) => visible.has(k))) notFound();
  const { card, rows } = await loadBudgetSnapshot(cardId);
  const masked = Object.fromEntries(AMOUNT_KEYS.filter((key) => !visible.has(BUDGET_FIELDS[key])).map((key) => [key, null]));
  return { card: { budgetTitle: card.budgetTitle, accountId: card.accountId, requestedAmount: card.requestedAmount, approvedAmount: card.approvedAmount, actualAmount: card.actualAmount, ...masked }, rows: rows.map((row) => ({ ...row, ...masked })), revision: card.budgetRevision, defaultAccountId: board.defaultAccountId };
}

export async function setCardStatusAction(
  cardId: number,
  statusId: number,
): Promise<void> {
  if (!isDbId(statusId)) return;
  const { user, board, card } = await loadCard(cardId, false);
  if (!(await canEditBoard(user, board))) {
    await moveCardAction(cardId, statusId, []);
    revalidatePath(`/intern/card/${cardId}`);
    return;
  }
  const [target] = await db
    .select({ id: boardStatuses.id, name: boardStatuses.name })
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, statusId), eq(boardStatuses.boardId, board.id))))
    .limit(1);
  if (!target) return;
  // Alle Entscheidungen aus der gesperrten Zeile: Parallele Sperren, Buchungen oder
  // Verschiebungen dürfen weder Trigger doppelt auslösen noch die Endspalten-Prüfung umgehen.
  let statusChanged = false;
  let previousStatusId = card.statusId;
  await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, card.id))).for("update");
    if (!fresh || fresh.boardId !== board.id) throw new Error(CARD_GONE);
    // Volles Schreibrecht live (Deaktivierung, Sitzungswiderruf, Herabstufung oder entzogene Freigabe).
    const live = await lockLiveBoardWriter(tx, user.id, fresh.boardId, board.id, user.sessionVersion);
    if (!live) throw new Error(WRITE_REVOKED);
    const liveBoard = live.board;
    previousStatusId = fresh.statusId;
    statusChanged = fresh.statusId !== statusId;
    if (!statusChanged) return;
    // Gesperrte Karten behalten archivedAt; ihre Verschiebung erzeugte eine unsichtbare Karte.
    if (fresh.archivedAt != null && fresh.lockedAt) throw new Error("Diese Karte liegt im Archiv und ist dauerhaft gesperrt.");
    const finalError = await bookedFinalStatusError(fresh.id, liveBoard, statusId, tx);
    if (finalError) throw new Error(finalError);
    // Leihboard: Erreicht die Karte die Ausleih-Spalte, muss der Bestand unter
    // denselben Sperren wie bei Anfragen noch frei sein (keine Überbuchung).
    if (liveBoard.inventoryBoardId != null) {
      const loanError = await loanCardMoveError(tx, fresh.id, statusId);
      if (loanError) throw new Error(loanError);
    }
    // Bei Statuswechsel die Karte ans Ende der Zielspalte setzen (sonst landet
    // sie nach (position,id) an willkürlicher Stelle) — wie moveCardAction/REST.
    const [posRow] = await tx
      .select({ m: max(cards.position) })
      .from(cards)
      .where(
        trashAnd(activeRows.cards, and(
          eq(cards.boardId, liveBoard.id),
          eq(cards.statusId, statusId),
          isNull(cards.archivedAt),
        )),
      );
    await tx
      .update(cards)
      // Statuswechsel hebt die „Nachgereicht"-Markierung auf.
      .set({
        statusId,
        updatedAt: new Date(),
        position: (posRow?.m ?? -1) + 1,
        ...(fresh.lockedAt ? {} : { resubmittedAt: null }),
        // Eine archivierte Karte wird durch den Statuswechsel wieder aktiv
        // (sonst „Phantom"-Karte mit neuem Status, die ausgeblendet bleibt).
        // Leihkarten bleiben, wie sie sind: deren Archiv steuert das Inventar.
        ...(fresh.lockedAt || liveBoard.inventoryBoardId != null ? {} : { archivedAt: null }),
        doneSince: doneSinceForStatus(
          effectiveDoneStatusId(liveBoard),
          statusId,
          fresh.doneSince,
        ),
      })
      .where(eq(cards.id, fresh.id));
  });
  if (statusChanged) {
    const [old] = await db
      .select({ name: boardStatuses.name })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.id, previousStatusId)))
      .limit(1);
    await logActivity(
      card.id,
      user.id,
      "status",
      `${old?.name ?? "?"} → ${target.name}`,
    );

    await applyStatusTriggerAssignments(card.id, statusId);
    // Aufgabentracking: nur auf System-/Leihboards den verknüpften Vorgang aus
    // der Kartenspalte ableiten (wie moveCardAction) — spart auf normalen Boards
    // die Transaktion/Advisory-Lock/Query.
    if (board.inventoryBoardId != null) {
      await syncLoanFromCard(card.id, statusId);
    }
  }
  await maybeArchive(card.id);
  revalidatePath(`/intern/card/${card.id}`);
  revalidatePath(`/intern/board/${board.id}`);
}

export async function uploadAttachmentAction(
  cardId: number,
  kind: AttachmentKind,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const { user, board, card } = await loadCard(cardId);
  // Bescheid und frühere Fassungen entstehen ausschließlich im Antragsportal-Ablauf.
  if (!(USER_UPLOAD_KINDS as readonly string[]).includes(kind)) return { error: "Dieser Dateibereich kann nicht hochgeladen werden." };
  const visible = await visibleFields(board.id);
  if (!visible.has(CARD_ATTACHMENT_FIELD[kind])) {
    return { error: "Dieses Feld ist auf dem Board nicht aktiviert." };
  }
  if (kind === "finance_request" && await isPortalCard(card.id)) return { error: PORTAL_FINANCE_REQUEST_MESSAGE };

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  const allowed = kind === "student_card" ? AUSWEIS_MIME : PDF_MIME;
  const err = await validateUploadContent(file, allowed);
  if (err) return { error: err };

  const saved = await saveAntragFile(card.id, file);
  const label =
    CARD_FIELD_LABELS[
      CARD_ATTACHMENT_FIELD[kind] as keyof typeof CARD_FIELD_LABELS
    ];

  // Prüfsummen der zu ersetzenden Datei außerhalb der Kartensperre ermitteln.
  const hashes = kind === "other" ? undefined : await prehashStoredFiles((await db
    .select({ id: attachments.id, path: attachments.path })
    .from(attachments)
    .where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind, kind))))).map((ex) => ({ fileTable: "attachments" as const, fileId: ex.id, path: ex.path })));
  // Replaced slot files share the same 30-day recycle bin as manual deletions.
  try {
    await db.transaction(async (tx) => {
      // Alle Datei-Erstellungen derselben Karte serialisieren. Das stellt auch
      // sicher, dass ein manueller Upload `Anweisung 2.pdf` bei der nächsten
      // automatischen Nummerierung unmittelbar berücksichtigt wird.
      await lockWritableCard(tx, user.id, board.id, card.id, user.sessionVersion);
      if (!(await getVisibleFieldKeys(board.id, tx)).has(CARD_ATTACHMENT_FIELD[kind])) throw new CardWriteRejected("Dieses Feld ist auf dem Board nicht aktiviert.");
      // Unter der Kartensperre erneut: Eine parallel eingegangene Portal-Fassung belegt den Slot selbst.
      if (kind === "finance_request" && await isPortalCard(card.id, tx)) throw new PortalFinanceRequestError();
      let folderId: number | null = null;
      const replaced: Record<string, unknown>[] = [];
      if (kind !== "other") {
        const existing = await tx
          .select()
          .from(attachments)
          .where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind, kind))));
        for (const ex of existing) {
          folderId = ex.folderId;
          const before = { fileId: ex.id, filename: ex.filename, size: ex.size, mime: ex.mime, sha256: await knownFileSha(tx, "attachments", ex.id, ex.path, hashes) };
          // Das ersetzte Original bleibt 30 Tage im Datei-Papierkorb; protokolliert wird EIN „replace"-Ereignis.
          const trashEntryId = await stageAttachmentTrash(tx, card.id, ex.id, user.id, { audit: false });
          replaced.push({ ...before, trashEntryId });
        }
      }
      const [inserted] = await tx.insert(attachments).values({
        cardId: card.id,
        kind,
        filename: saved.filename,
        folderId,
        path: saved.relPath,
        mime: saved.mime,
        size: saved.size,
        uploadedBy: user.id,
      }).returning();
      await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, card.id));
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: user.id,
        type: "attachment_added",
        detail: `${replaced.length ? "Datei ersetzt" : "Datei hinzugefügt"}: ${describeCardFile(inserted)}${replaced.length ? ` (vorher: ${replaced.map((r) => r.filename).join(", ")})` : ""}`,
      });
      await logFileEvent(tx, { ...cardFileFields(inserted), action: replaced.length ? "replace" : "upload", actor: userActor(user.id), boardId: board.id, sha256: saved.sha256,
        details: { source: "web", area: label, ...(replaced.length ? { before: replaced.length === 1 ? replaced[0] : replaced } : {}) } });
    });
  } catch (e) {
    // Transaktion gescheitert → frisch geschriebene Datei wieder entfernen.
    await deleteStoredFile(saved.relPath);
    if (e instanceof PortalFinanceRequestError) return { error: PORTAL_FINANCE_REQUEST_MESSAGE };
    if (e instanceof CardWriteRejected) return { error: e.message };
    if ((e as { code?: string }).code === "23505") {
      return {
        error: "In diesen Slot wird gerade eine Datei hochgeladen. Bitte erneut versuchen.",
      };
    }
    return { error: "Upload fehlgeschlagen. Bitte erneut versuchen." };
  }

  revalidatePath(`/intern/card/${card.id}`);
  revalidatePath(`/intern/board/${board.id}/papierkorb`);
  return { success: "Datei hochgeladen." };
}

export async function deleteAttachmentAction(
  cardId: number,
  attachmentId: number,
): Promise<void> {
  if (
    !Number.isSafeInteger(attachmentId) ||
    attachmentId < 1 ||
    attachmentId > 2_147_483_647
  ) {
    return;
  }
  const { user, board, card } = await loadCard(cardId);
  const [att] = await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, and(eq(attachments.id, attachmentId), eq(attachments.cardId, card.id))))
    .limit(1);
  if (!att) return;
  const visible = await visibleFields(board.id);
  if (!isCardAttachmentVisible(att, visible)) return;
  // Bescheid, frühere Fassungen und das gesiegelte Antrags-PDF entstehen und
  // wechseln nur im Antragsportal-Ablauf; sie sind nicht löschbar.
  if (!isUserManagedAttachment(att) || await isPortalApplicationPdf(att.id)) return;
  const hashes = await prehashStoredFiles([{ fileTable: "attachments", fileId: att.id, path: att.path }]);
  const staged = await db.transaction(async (tx) => {
    // Karte gesperrt? (requireMutableCard sperrt die Zeile) — dann live Board, Schreibrecht und Feld.
    const fresh = await requireMutableCard(tx, card.id);
    if (!(await lockLiveBoardWriter(tx, user.id, fresh.boardId, board.id, user.sessionVersion))) return false;
    if (!isCardAttachmentVisible(att, await getVisibleFieldKeys(board.id, tx))) return false;
    await stageAttachmentTrash(tx, card.id, att.id, user.id, { details: { source: "web" }, hashes });
    return true;
  });
  if (!staged) return;
  revalidatePath(`/intern/board/${board.id}/papierkorb`);
  revalidatePath(`/intern/card/${card.id}`);
}

async function removeCard(cardId: number, confirmation: unknown) {
  const {user,board}=await loadCard(cardId);
  await moveToTrash(user,"card",cardId,confirmation);
  revalidatePath(`/intern/board/${board.id}`);
  revalidatePath(`/intern/board/${board.id}/papierkorb`);
  revalidatePath(`/intern/card/${cardId}`);
  return board.id;
}
export async function deleteCardAction(cardId: number, confirmation?: unknown): Promise<{error?:string}|void> {
  let boardId:number;
  try { boardId=await removeCard(cardId,confirmation); }
  catch(error){if(error instanceof TrashError)return {error:error.message};throw error;}
  redirect(`/intern/board/${boardId}`);
}
/** A new, autosaved card is retained in the bin when explicitly discarded. */
export async function discardCardAction(cardId: number, confirmation?: unknown): Promise<{error?:string}|void> {
  try { await removeCard(cardId,confirmation); }
  catch(error){if(error instanceof TrashError)return {error:error.message};throw error;}
}

// ---------------------------------------------------------------------------
// Kommentare (rein intern)
// ---------------------------------------------------------------------------
export async function addCommentAction(
  cardId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const { user, board, card } = await loadCard(cardId);
  // Mehrzeilig bereinigen wie Notizen: NUL lehnt PostgreSQL ab (500), innere
  // Umbrüche bleiben erhalten.
  const body = sanitizeMultiLine(formData.get("body"));
  if (!body) return { error: "Kommentar darf nicht leer sein." };
  try {
    await db.transaction(async (tx) => {
      await lockWritableCard(tx, user.id, board.id, card.id, user.sessionVersion);
      await tx.insert(cardComments).values({
        cardId: card.id,
        userId: user.id,
        body: body.slice(0, 5000),
      });
    });
  } catch (error) {
    if (error instanceof CardWriteRejected) return { error: error.message };
    throw error;
  }
  revalidatePath(`/intern/card/${card.id}`);
  return { success: "Kommentar hinzugefügt." };
}

/** Löschen darf der Autor selbst oder ein Board-Verwalter (Eigentümer/Admin). */
export async function deleteCommentAction(
  cardId: number,
  commentId: number,
): Promise<void> {
  const { user, board, card } = await loadCard(cardId);
  // Manipulierte RPC-Argumente dürfen keinen pg-Fehler/500 auslösen
  // (gleiches Muster wie deleteAttachmentAction).
  if (!isDbId(commentId)) return;
  const [c] = await db
    .select()
    .from(cardComments)
    .where(and(eq(cardComments.id, commentId), eq(cardComments.cardId, card.id)))
    .limit(1);
  if (!c) return;
  if (c.userId !== user.id && !(await canManageBoard(user, board))) return;
  await db.transaction(async (tx) => {
    const live = await lockWritableCard(tx, user.id, board.id, card.id, user.sessionVersion);
    // Fremde Kommentare nur mit live geprüftem Verwaltungsrecht (Person und Board sind FOR SHARE gesperrt).
    if (c.userId !== user.id && !(await canManageBoard(live.user, live.board, tx))) throw new CardWriteRejected(WRITE_REVOKED);
    await tx.delete(cardComments).where(and(eq(cardComments.id, c.id), eq(cardComments.cardId, card.id)));
  }).catch((error) => { if (!(error instanceof CardWriteRejected)) throw error; });
  revalidatePath(`/intern/card/${card.id}`);
}
