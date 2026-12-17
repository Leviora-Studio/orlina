// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { isDbId } from "@/lib/db-id";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { emailAddressSchema } from "@/lib/email-validation";
import { discardOutboxForCards, discardOutboxForLoans, queueConfirmation } from "@/lib/email";
import { db } from "@/lib/db";
import {
  attachments,
  boardStatuses,
  cardActivity,
  cards,
  inventoryAttachments,
  inventoryBoardFields,
  inventoryBoards,
  inventoryDefects,
  inventoryItems,
  inventoryLoanItems,
  inventoryLoans,
  users,
  type InventoryDefect,
  type InventoryLoan,
} from "@/lib/db/schema";
import { deleteStoredFile } from "@/lib/attachments";
import { cardFileFields, inventoryFileFields, knownFileSha, logFileEvent, prehashStoredFiles, PUBLIC_ACTOR, userActor } from "@/lib/file-audit";
import { finalizeCardFileTrash, prehashCardFiles } from "@/lib/attachment-trash";
import { dbErrorWithoutParams } from "@/lib/db-errors";
import { generateToken, isTokenConflict } from "@/lib/token";
import { isValidStatusToken } from "@/lib/public-status-url";
import { InventoryForbiddenError, lockLiveInventoryWriter } from "@/lib/inventory";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import {
  LOAN_CONTRACT_PROVIDED_COLUMN,
  LOAN_CONTRACT_SIGNED_COLUMN,
} from "@/lib/boards";

// Drizzle-Transaktionshandle (für Helfer, die in einer bestehenden Tx laufen).
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Eine reservierte Einheit eines Vorgangs: ein konkretes Stück + Menge. Gruppen
 * liefern je Stück quantity=1; ein Mengen-Gegenstand liefert EIN Stück mit der
 * gewünschten Anzahl.
 */
export type LoanUnit = { itemId: number; quantity: number };

/**
 * Aufgabentracking: Hat das Inventar-Board der Stücke ein Ziel-Board gesetzt,
 * wird für den Vorgang eine Karte in dessen erster Spalte angelegt und mit dem
 * Vorgang verknüpft. Ohne Ziel-Board passiert nichts.
 */
async function maybeCreateTrackingCard(
  tx: Tx,
  units: LoanUnit[],
  loanId: number,
  info: { borrower: string; borrowerEmail:string|null; purpose: string | null },
  opts?: { active?: boolean },
): Promise<void> {
  const leadId = units[0]?.itemId;
  if (leadId == null) return;
  const totalQty = units.reduce((s, u) => s + u.quantity, 0);
  const [firstItem] = await tx
    .select({ boardId: inventoryItems.boardId, name: inventoryItems.name })
    .from(inventoryItems)
    .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, leadId)))
    .limit(1);
  if (!firstItem) return;

  const [invBoard] = await tx
    .select({
      loanBoardId: inventoryBoards.loanBoardId,
      loanActiveStatusId: inventoryBoards.loanActiveStatusId,
    })
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, firstItem.boardId)))
    .limit(1);
  if (!invBoard?.loanBoardId) return;

  let targetColId: number | null = null;
  if (opts?.active && invBoard.loanActiveStatusId != null) {
    const [activeCol] = await tx
      .select({ id: boardStatuses.id })
      .from(boardStatuses)
      .where(
        trashAnd(
          activeRows.boardStatuses,
          and(
            eq(boardStatuses.boardId, invBoard.loanBoardId),
            eq(boardStatuses.id, invBoard.loanActiveStatusId),
          ),
        ),
      )
      .limit(1);
    if (activeCol) targetColId = activeCol.id;
  }
  if (targetColId == null) {
    const [firstCol] = await tx
      .select({ id: boardStatuses.id })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, invBoard.loanBoardId)))
      .orderBy(asc(boardStatuses.position))
      .limit(1);
    if (!firstCol) return;
    targetColId = firstCol.id;
  }

  let title = firstItem.name || "Leihgegenstand";
  if (totalQty > 1) title = `${title} ×${totalQty}`;

  const [maxRow] = await tx
    .select({ m: sql<number>`coalesce(max(${cards.position}), -1)` })
    .from(cards)
    .where(
      trashAnd(activeRows.cards, and(
        eq(cards.boardId, invBoard.loanBoardId),
        eq(cards.statusId, targetColId),
      )),
    );
  const position = (maxRow?.m ?? -1) + 1;

  const [card] = await tx
    .insert(cards)
    .values({
      boardId: invBoard.loanBoardId,
      statusId: targetColId,
      title,
      applicant: info.borrower || "—",
      submitterEmail:info.borrowerEmail,
      token: generateToken(), // eigener Token; wird nicht veröffentlicht
      notes: info.purpose,
      position,
    })
    .returning({ id: cards.id });

  await tx.insert(cardActivity).values({
    cardId: card.id,
    userId: null,
    type: "created",
    detail: "Leihvorgang aus dem Inventar angelegt",
  });
  await tx
    .update(inventoryLoans)
    .set({ cardId: card.id })
    .where(eq(inventoryLoans.id, loanId));
}

// ---------------------------------------------------------------------------
// Entleihvorgänge
// ---------------------------------------------------------------------------

export type LoanInput = {
  borrower: string;
  borrowerEmail: string | null;
  purpose: string | null;
  startDate: string | null;
  endDate: string | null;
  notes: string | null;
};

/**
 * Eingangsbereinigung der freien Texte eines Vorgangs (`lib/text.ts`) — hier im
 * gemeinsamen Service, damit ÖFFENTLICHE Anfrage und interner Weg nicht
 * auseinanderlaufen (dasselbe Muster wie `submitPublicApplication`). Ohne sie
 * wanderten NUL- und andere Steuerzeichen bis in den INSERT: NUL lehnt
 * PostgreSQL ab — die öffentliche Anfrage endete dann in einem von außen
 * auslösbaren 500 statt einer Validierungsmeldung.
 */
/** Längengrenzen der Vorgangstexte (öffentliche Anfrage weist Überlängen ab). */
export const LOAN_BORROWER_MAX = 200;
export const LOAN_PURPOSE_MAX = 500;
const LOAN_EMAIL_MAX = 320;
const LOAN_NOTES_MAX = 2000;

function normalizeLoanInput(data: LoanInput): LoanInput {
  // Zusätzlich zur Prüfung an den Eingängen gekappt (Verteidigung in der Tiefe):
  // die Texte wandern in Karte, Outbox und Bestätigungs-PDF.
  const single = (v: string | null, max: number): string | null => {
    if (v == null) return null;
    const s = sanitizeSingleLine(v).slice(0, max);
    return s === "" ? null : s;
  };
  return {
    borrower: sanitizeSingleLine(data.borrower).slice(0, LOAN_BORROWER_MAX),
    borrowerEmail: single(data.borrowerEmail, LOAN_EMAIL_MAX),
    purpose: single(data.purpose, LOAN_PURPOSE_MAX),
    startDate: data.startDate,
    endDate: data.endDate,
    // Mehrzeilig: innere Umbrüche sind Inhalt (interne Notizen).
    notes: data.notes == null ? null : sanitizeMultiLine(data.notes).slice(0, LOAN_NOTES_MAX) || null,
  };
}

/** Alle Entleihvorgänge, die ein Gegenstand (mit)betrifft (neueste zuerst). */
/** Interne Liste der Vorgänge eines Gegenstands — OHNE öffentlichen Status-Token. */
export type InternalInventoryLoan = Omit<InventoryLoan, "token">;
const { token: _publicLoanToken, ...internalLoanColumns } = getTableColumns(inventoryLoans);

export async function listLoans(itemId: number): Promise<InternalInventoryLoan[]> {
  const rows = await db
    .select({ l: internalLoanColumns })
    .from(inventoryLoanItems)
    .innerJoin(inventoryLoans, trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, inventoryLoanItems.loanId)))
    .where(eq(inventoryLoanItems.itemId, itemId))
    .orderBy(desc(inventoryLoans.createdAt));
  return rows.map((r) => r.l);
}

/** Interner Vorgang — OHNE öffentlichen Status-Token (öffentlich: `getLoanByToken`). */
export async function getLoanById(
  loanId: number,
): Promise<InternalInventoryLoan | undefined> {
  if (!isDbId(loanId)) return undefined;
  const [row] = await db
    .select(internalLoanColumns)
    .from(inventoryLoans)
    .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
    .limit(1);
  return row;
}

/**
 * Die konkreten Stücke eines Vorgangs inkl. der ihm zugeordneten MENGE
 * (Einzel-/Gruppenstücke: 1; Mengen-Gegenstand: die reservierte Anzahl).
 */
export async function getLoanItems(
  loanId: number,
): Promise<
  { id: number; number: string | null; name: string; quantity: number }[]
> {
  return db
    .select({
      id: inventoryItems.id,
      number: inventoryItems.number,
      name: inventoryItems.name,
      quantity: inventoryLoanItems.quantity,
    })
    .from(inventoryLoanItems)
    .innerJoin(inventoryItems, trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, inventoryLoanItems.itemId)))
    .where(eq(inventoryLoanItems.loanId, loanId))
    .orderBy(inventoryItems.number, inventoryItems.id);
}

/**
 * Bestätigte/zugeordnete Gesamtmenge eines Vorgangs = Summe der Mengen aller
 * zugeordneten Stücke (Gruppen: 1 je Stück; Mengen-Gegenstand: die Anzahl).
 */
export async function getConfirmedQuantity(loanId: number): Promise<number> {
  const [row] = await db
    .select({
      n: sql<number>`coalesce(sum(${inventoryLoanItems.quantity}), 0)::int`,
    })
    .from(inventoryLoanItems)
    .where(eq(inventoryLoanItems.loanId, loanId));
  return row?.n ?? 0;
}

/** Aktualisiert den Titel der Tracking-Karte anhand Leit-Stück + Stückzahl. */
export async function updateTrackingCardTitle(loanId: number): Promise<void> {
  const loan = await getLoanById(loanId);
  if (!loan?.cardId) return;
  const [lead] = await db
    .select({ name: inventoryItems.name })
    .from(inventoryItems)
    .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
    .limit(1);
  const [cnt] = await db
    .select({
      n: sql<number>`coalesce(sum(${inventoryLoanItems.quantity}), 1)::int`,
    })
    .from(inventoryLoanItems)
    .where(eq(inventoryLoanItems.loanId, loanId));
  let title = lead?.name || "Leihgegenstand";
  if ((cnt?.n ?? 1) > 1) title = `${title} ×${cnt.n}`;
  await db
    .update(cards)
    .set({ title, updatedAt: new Date() })
    .where(eq(cards.id, loan.cardId));
}

/**
 * Stücke der Obergruppe eines Vorgangs, von denen noch mindestens eine EINHEIT
 * zusätzlich buchbar ist (`free` = noch freie Menge FÜR diesen Vorgang). Enthält
 * bewusst auch bereits zugeordnete Mengen-Stücke — von ihnen lässt sich eine
 * weitere Einheit ergänzen, solange Bestand frei ist. Leer, wenn das Leit-Stück
 * keiner Obergruppe angehört.
 */
export async function getAddableGroupUnits(
  loanId: number,
): Promise<
  { id: number; number: string | null; name: string; free: number }[]
> {
  const loan = await getLoanById(loanId);
  if (!loan) return [];
  const [lead] = await db
    .select({
      boardId: inventoryItems.boardId,
      groupName: inventoryItems.groupName,
    })
    .from(inventoryItems)
    .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
    .limit(1);
  if (!lead?.groupName) return [];
  const candidates = await db
    .select({
      id: inventoryItems.id,
      number: inventoryItems.number,
      name: inventoryItems.name,
    })
    .from(inventoryItems)
    .where(
      trashAnd(activeRows.inventoryItems, and(
        eq(inventoryItems.boardId, lead.boardId),
        eq(inventoryItems.groupName, lead.groupName),
        eq(inventoryItems.condition, "active"),
        eq(inventoryItems.lendable, true),
      )),
    )
    .orderBy(inventoryItems.number, inventoryItems.id);
  if (!candidates.length) return [];

  const free = await getFreeQuantities(
    candidates.map((c) => c.id),
    { excludeLoanId: loanId },
  );
  return candidates
    .map((c) => ({ ...c, free: free.get(c.id) ?? 0 }))
    .filter((c) => c.free > 0);
}

/**
 * EINE weitere Einheit desselben Stücks/derselben Obergruppe zuordnen. Ist das
 * Stück bereits zugeordnet, wird seine Menge um 1 erhöht (Mengen-Stück),
 * andernfalls eine neue Zeile mit Menge 1 angelegt. Ohne freie Restmenge
 * passiert nichts.
 */
export async function addLoanItem(
  loanId: number,
  itemId: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    // ZWEI Sperren, IMMER in dieser Reihenfolge (siehe LOAN_ITEMS_LOCK_NS):
    //  1. Stück-Sperre — gegen gleichzeitige Anfragen auf denselben Bestand
    //     (`createLoanRequest`/`createLoan` nehmen dieselbe Sperre).
    //  2. Vorgangs-Sperre — gegen ein gleichzeitiges `removeLoanItem` AM SELBEN
    //     Vorgang. Ohne sie konnten Zuordnen und Entfernen ineinanderlaufen:
    //     Das Entfernen las die Mengen, das Zuordnen erhöhte sie dazwischen,
    //     und die anschließende DELETE-/Reduzier-Entscheidung fiel auf einem
    //     veralteten Stand (zwei Einheiten weg statt einer).
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${LOAN_REQUEST_LOCK_NS}, ${itemId})`,
    );
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${LOAN_ITEMS_LOCK_NS}, ${loanId})`,
    );
    const [loan] = await tx
      .select({ itemId: inventoryLoans.itemId, status: inventoryLoans.status })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .limit(1);
    // Abgeschlossene Vorgänge (zurückgegeben, abgelehnt, zurückgezogen) bleiben unverändert.
    if (!loan || !MUTABLE_LOAN_STATUSES.includes(loan.status)) return;
    const [lead] = await tx
      .select({
        boardId: inventoryItems.boardId,
        groupName: inventoryItems.groupName,
      })
      .from(inventoryItems)
      .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
      .limit(1);
    const [target] = await tx
      .select({
        boardId: inventoryItems.boardId,
        groupName: inventoryItems.groupName,
      })
      .from(inventoryItems)
      .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, itemId)))
      .limit(1);
    // Nur Stücke derselben Obergruppe/desselben Boards zulassen.
    if (
      !lead ||
      !target ||
      !lead.groupName ||
      target.boardId !== lead.boardId ||
      target.groupName !== lead.groupName
    ) {
      return;
    }
    // Ohne sichtbares Feld „Gruppe“ keine Gruppenzuordnung (die Mitgliedschaft bliebe sonst
    // über die Auswahl erkennbar).
    const [groupField] = await tx
      .select({ visible: inventoryBoardFields.visible })
      .from(inventoryBoardFields)
      .where(and(eq(inventoryBoardFields.boardId, lead.boardId), eq(inventoryBoardFields.fieldKey, "group")))
      .limit(1);
    if (!groupField?.visible) return;
    // Keine Überbuchung: nur zuordnen, wenn noch eine Einheit frei ist.
    const free = await getFreeQuantities([itemId], {
      excludeLoanId: loanId,
      tx,
    });
    if ((free.get(itemId) ?? 0) < 1) return;

    await tx
      .insert(inventoryLoanItems)
      .values({ loanId, itemId, quantity: 1 })
      .onConflictDoUpdate({
        target: [inventoryLoanItems.loanId, inventoryLoanItems.itemId],
        set: { quantity: sql`${inventoryLoanItems.quantity} + 1` },
      });
  });
  await updateTrackingCardTitle(loanId);
}

/**
 * EINE zugeordnete Einheit wieder entfernen: Menge > 1 wird reduziert, bei
 * Menge 1 fällt die Zeile weg. Die letzte Einheit des Vorgangs bleibt immer
 * bestehen; verschwindet die Zeile des Leit-Stücks, wandert die Leit-Rolle.
 */
export async function removeLoanItem(
  loanId: number,
  itemId: number,
): Promise<void> {
  // Lesen + Ändern + Leit-Stück-Umzug atomar (kein TOCTOU zwischen den Schritten).
  await db.transaction(async (tx) => {
    // Serialisieren gegen ein zweites Entfernen ODER ein Zuordnen AM SELBEN
    // VORGANG (`addLoanItem` nimmt dieselbe Sperre). Eine Transaktion allein
    // reichte nicht: Unter READ COMMITTED sehen zwei gleichzeitige Aufrufe
    // beide dieselbe Ausgangsmenge, und beide zogen 1 ab.
    // Bei Menge 2 endete das auf 0 und verletzte
    // `inventory_loan_items_quantity` (CHECK quantity >= 1) → HTTP 500; beim
    // `totalUnits <= 1`-Tor konnte so sogar der letzte Stück-Eintrag
    // verschwinden und ein Vorgang ohne Stück zurückbleiben.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${LOAN_ITEMS_LOCK_NS}, ${loanId})`,
    );
    const [current] = await tx
      .select({ status: inventoryLoans.status })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .limit(1);
    // Abgeschlossene Vorgänge (zurückgegeben, abgelehnt, zurückgezogen) bleiben unverändert.
    if (!current || !MUTABLE_LOAN_STATUSES.includes(current.status)) return;
    const rows = await tx
      .select({
        id: inventoryLoanItems.itemId,
        quantity: inventoryLoanItems.quantity,
      })
      .from(inventoryLoanItems)
      .where(eq(inventoryLoanItems.loanId, loanId));
    const row = rows.find((r) => r.id === itemId);
    const totalUnits = rows.reduce((s, r) => s + r.quantity, 0);
    // Letzte verbleibende Einheit bleibt (ein Vorgang ohne Stück ergibt nichts).
    if (!row || totalUnits <= 1) return;

    if (row.quantity > 1) {
      // Mengen-Zeile: nur um eine Einheit reduzieren, Zeile bleibt bestehen.
      // `quantity > 1` steht zusätzlich in der WHERE-Klausel — als zweiter
      // Riegel gegen die CHECK-Verletzung, unabhängig von der Sperre oben.
      await tx
        .update(inventoryLoanItems)
        .set({ quantity: sql`${inventoryLoanItems.quantity} - 1` })
        .where(
          and(
            eq(inventoryLoanItems.loanId, loanId),
            eq(inventoryLoanItems.itemId, itemId),
            gt(inventoryLoanItems.quantity, 1),
          ),
        );
      return;
    }

    await tx
      .delete(inventoryLoanItems)
      .where(
        and(
          eq(inventoryLoanItems.loanId, loanId),
          eq(inventoryLoanItems.itemId, itemId),
        ),
      );
    const [loan] = await tx
      .select({ itemId: inventoryLoans.itemId })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .limit(1);
    if (loan && loan.itemId === itemId) {
      const nextLead = rows.find((r) => r.id !== itemId)?.id;
      if (nextLead != null) {
        await tx
          .update(inventoryLoans)
          .set({ itemId: nextLead })
          .where(eq(inventoryLoans.id, loanId));
      }
    }
  });
  await updateTrackingCardTitle(loanId);
}

/**
 * Neuen Entleihvorgang anlegen — reserviert 1..n konkrete Stücke. `itemIds[0]`
 * ist das Leit-Stück (loans.item_id), alle Stücke landen in loan_items.
 *
 * Wie die öffentliche Anfrage gegen Überbuchung abgesichert: dieselben
 * Stück-Sperren (`loanRequestLockIds`) und dieselbe Prüfung der freien Menge
 * INNERHALB der Sperren. Vorher lief der interne Weg ganz ohne beides — die
 * Vorprüfung der Server-Action griff nur bei Mengen-Gegenständen und war
 * ohnehin ein TOCTOU-Fenster; ein bereits verliehenes Einzelstück ließ sich so
 * ein zweites Mal ausleihen. Bei zu wenig freier Menge wirft die Funktion
 * `LoanCapacityError` — der Aufrufer entscheidet, wie er das meldet.
 */
export async function createLoan(
  units: LoanUnit[],
  createdBy: number | null,
  rawData: LoanInput,
): Promise<number> {
  const data = normalizeLoanInput(rawData);
  const totalQty = units.reduce((s, u) => s + u.quantity, 0);
  // maybeCreateTrackingCard vergibt einen Karten-Token; kollidiert er (faktisch
  // unmöglich), bricht die Transaktion ab → erneut versuchen (wie createLoanRequest).
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        // Sperrreihenfolge und Prüfung identisch zu createLoanRequest, damit
        // öffentlicher und interner Weg nicht auseinanderlaufen können.
        for (const lockItemId of loanRequestLockIds(units)) {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(${LOAN_REQUEST_LOCK_NS}, ${lockItemId})`,
          );
        }
        const free = await getFreeQuantities(
          units.map((u) => u.itemId),
          { tx },
        );
        for (const u of units) {
          if (u.quantity > (free.get(u.itemId) ?? 0)) {
            throw new LoanCapacityError();
          }
        }

        const [row] = await tx
          .insert(inventoryLoans)
          .values({
            itemId: units[0].itemId,
            createdBy,
            requestedQuantity: totalQty,
            ...data,
          })
          .returning({ id: inventoryLoans.id });
        await tx.insert(inventoryLoanItems).values(
          units.map((u) => ({
            loanId: row.id,
            itemId: u.itemId,
            quantity: u.quantity,
          })),
        );
        await maybeCreateTrackingCard(tx, units, row.id, {
          borrower: data.borrower,
          borrowerEmail:data.borrowerEmail,
          purpose: data.purpose,
        }, { active: true });
        return row.id;
      });
    } catch (e) {
      if (isTokenConflict(e)) continue;
      throw e;
    }
  }
  throw new Error("Konnte den Vorgang nicht anlegen (Token-Kollision).");
}

/**
 * Vorgang als zurückgegeben markieren (beendet den laufenden Entleihzeitraum).
 * Nur laufende, noch nicht zurückgegebene Vorgänge OHNE Tracking-Karte — bei
 * kartengeführten Vorgängen ist allein die Kartenspalte maßgeblich, und End-
 * zustände (abgelehnt/zurückgezogen) dürfen nicht wieder auftauchen.
 */
export async function returnLoan(loanId: number): Promise<void> {
  await db
    .update(inventoryLoans)
    .set({ returnedAt: new Date(), status: "returned" })
    .where(
      and(
        eq(inventoryLoans.id, loanId),
        eq(inventoryLoans.status, "active"),
        isNull(inventoryLoans.returnedAt),
        isNull(inventoryLoans.cardId),
      ),
    );
}

export async function deleteLoan(
  loanId: number,
  actorUserId: number | null = null,
  sessionVersion?: number,
): Promise<void> {
  // Alle Datenbankschritte in EINER Transaktion. Vorher waren es vier einzelne
  // Anweisungen: Brach eine davon ab (Verbindungsabbruch, Neustart), blieb ein
  // halb gelöschter Vorgang zurück — etwa gelöschte Ausweiszeilen bei noch
  // existierendem Vorgang oder ein gelöschter Vorgang mit verwaister
  // Tracking-Karte auf dem Leihboard.
  //
  // Die Dateien werden bewusst ERST NACH dem Commit vom Datenträger geräumt:
  // Ein Rollback kann eine gelöschte Datei nicht zurückholen, umgekehrt ist ein
  // übrig gebliebenes Dateifragment ohne Datenbankzeile folgenlos.
  // Prüfsummen der betroffenen Dateien VOR der Transaktion (keine Datei-IO unter Sperren).
  const [preLoan] = await db.select({ cardId: inventoryLoans.cardId }).from(inventoryLoans).where(eq(inventoryLoans.id, loanId)).limit(1);
  const preAusweise = await db.select({ id: inventoryAttachments.id, path: inventoryAttachments.path }).from(inventoryAttachments)
    .where(and(eq(inventoryAttachments.loanId, loanId), eq(inventoryAttachments.kind, "student_card")));
  const hashes = new Map([
    ...await prehashStoredFiles(preAusweise.map((file) => ({ fileTable: "inventory_attachments" as const, fileId: file.id, path: file.path }))),
    ...await prehashCardFiles(preLoan?.cardId != null ? [preLoan.cardId] : []),
  ]);
  const geloeschteDateien = await db.transaction(async (tx) => {
    const paths: string[] = [];
    // Sperrreihenfolge: LOAN_ITEMS_LOCK_NS -> LOAN_SYNC_LOCK_NS -> cards -> inventory_loans -> inventory_items.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_ITEMS_LOCK_NS}, ${loanId})`);
    const [peek] = await tx
      .select({ cardId: inventoryLoans.cardId })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .limit(1);
    if (!peek) return paths;
    if (peek.cardId != null) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_SYNC_LOCK_NS}, ${peek.cardId})`);
      await tx.select({ id: cards.id }).from(cards).where(eq(cards.id, peek.cardId)).for("update");
    }
    // Verknüpfte Tracking-Karte mitlöschen, damit keine Karteileiche übrig bleibt.
    const [loan] = await tx
      .select({ cardId: inventoryLoans.cardId, itemId: inventoryLoans.itemId })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .for("update")
      .limit(1);
    if (!loan) return paths;
    const [item] = await tx
      .select({ boardId: inventoryItems.boardId })
      .from(inventoryItems)
      .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
      .for("share")
      .limit(1);
    if (!item) return paths;
    if (actorUserId != null && !(await lockLiveInventoryWriter(tx, actorUserId, item.boardId, sessionVersion))) {
      throw new InventoryForbiddenError("Kein Schreibzugriff auf dieses Inventar.");
    }
    const actor = userActor(actorUserId);

    // Studierendenausweise dieses Vorgangs VORHER löschen (Zeile + Datei).
    // `inventory_attachments.loan_id` ist ON DELETE SET NULL — der Ausweis bliebe
    // sonst als unzugeordnetes Ausweisdokument am Gegenstand hängen. Die übrigen
    // Arten (Belege/Verträge) bleiben als Historie bewusst erhalten.
    const ausweise = await tx
      .delete(inventoryAttachments)
      .where(
        and(
          eq(inventoryAttachments.loanId, loanId),
          eq(inventoryAttachments.kind, "student_card"),
        ),
      )
      .returning();
    paths.push(...ausweise.map((a) => a.path));
    for (const file of ausweise) await logFileEvent(tx, { ...inventoryFileFields(file), action: "delete", actor,
      sha256: await knownFileSha(tx, "inventory_attachments", file.id, file.path, hashes), details: { source: "web", reason: "Leihvorgang gelöscht", finallyDeleted: true } });

    // Bestätigungsaufträge mit dem Status-Link dieses Vorgangs verwerfen.
    await discardOutboxForLoans(tx, [loanId]);
    if (loan.cardId != null) await discardOutboxForCards(tx, [loan.cardId]);
    await tx.delete(inventoryLoans).where(eq(inventoryLoans.id, loanId));
    if (loan.cardId != null) {
      // Die Tracking-Karte ist eine ganz normale Kanban-Karte: Jedes
      // Board-Mitglied kann PDFs an sie hängen. `attachments.card_id` ist
      // ON DELETE CASCADE — die Zeilen verschwinden mit der Karte, die DATEIEN
      // im Upload-Verzeichnis aber nicht. Pfade deshalb vor dem Löschen sichern
      // (gleiches Muster wie `removeCard` und Papierkorb-Bereinigung).
      const kartenDateien = await tx
        .select()
        .from(attachments)
        .where(trashAnd(activeRows.attachments, eq(attachments.cardId, loan.cardId)));
      paths.push(...kartenDateien.map((a) => a.path));
      // Die Karte verschwindet sofort; ihr bisheriges Dateiprotokoll bleibt erhalten
      // (card_id wird NULL), die Löschung ihrer Dateien steht im Protokoll des Gegenstands.
      const reason = "Leihvorgang samt Tracking-Karte gelöscht";
      for (const file of kartenDateien) await logFileEvent(tx, { ...cardFileFields(file), itemId: loan.itemId, loanId, action: "delete", actor,
        sha256: await knownFileSha(tx, "attachments", file.id, file.path, hashes), details: { source: "web", reason, trackingCardId: loan.cardId, finallyDeleted: true } });
      paths.push(...await finalizeCardFileTrash(tx, loan.cardId, actor, { itemId: loan.itemId, loanId, reason }, hashes));
      await tx.delete(cards).where(eq(cards.id, loan.cardId));
    }
    return paths;
  });
  for (const path of geloeschteDateien) {
    await deleteStoredFile(path);
  }
}

/** Hinweise des Verleihers an den Entleiher setzen (über Status-Link sichtbar). */
export async function setLoanBorrowerNote(
  loanId: number,
  note: string | null,
): Promise<void> {
  // Öffentlich sichtbarer Text (Status-Link) → gleiche Eingangsbereinigung wie
  // die übrigen freien Texte; leer bereinigt = kein Hinweis.
  const clean = note == null ? null : sanitizeMultiLine(note) || null;
  await db
    .update(inventoryLoans)
    .set({ borrowerNote: clean })
    .where(eq(inventoryLoans.id, loanId));
}

/**
 * Die gewünschte Menge ist zwischen Verfügbarkeitsprüfung und Anlage weg-
 * geschnappt worden. Eigener Fehlertyp, damit die Server-Action daraus eine
 * verständliche Meldung machen kann (statt eines 500ers).
 */
export class LoanCapacityError extends Error {
  constructor(message = "Die gewünschte Menge ist nicht mehr verfügbar.") {
    super(message);
    this.name = "LoanCapacityError";
  }
}

// Advisory-Lock-Namespace, der Anfragen auf DIESELBEN Stücke serialisiert
// ("LR" = Loan Request) — verhindert Überbuchung durch zwei gleichzeitige
// Anfragen, die beide noch die alte Verfügbarkeit gesehen haben.
export const LOAN_REQUEST_LOCK_NS = 0x4c52;

/**
 * Die Stück-IDs, die eine Anfrage sperren muss: ALLE beteiligten Stücke,
 * dedupliziert und AUFSTEIGEND sortiert.
 *
 * Nur das Leit-Stück zu sperren reichte nicht: Eine Obergruppen-Anfrage
 * reserviert mehrere Stücke, nimmt aber nur den Lock auf `units[0]`. Eine
 * zweite, gleichzeitige Anfrage mit einem anderen Leit-Stück — etwa die direkte
 * Einzel-/Mengen-Anfrage auf ein Gruppenmitglied über
 * `/inventar/{id}/anfrage?item=…` — wartete deshalb nicht, sah dieselbe freie
 * Menge und buchte denselben Bestand ein zweites Mal (Überbuchung).
 *
 * Die aufsteigende Sortierung ist Pflicht: Zwei Anfragen mit überlappenden
 * Stückmengen nehmen die Sperren so immer in derselben Reihenfolge und können
 * einander nicht verklemmen.
 */
export function loanRequestLockIds(units: LoanUnit[]): number[] {
  return [...new Set(units.map((u) => u.itemId))].sort((a, b) => a - b);
}

// Namespace für den Lock, der Stück-Zuordnungen EINES Vorgangs serialisiert
// (pg_advisory_xact_lock(ns, loanId)); "LI" = Loan Items.
//
// SPERRREIHENFOLGE (verbindlich): erst LOAN_REQUEST_LOCK_NS (Stück), dann
// LOAN_ITEMS_LOCK_NS (Vorgang). `addLoanItem` braucht beide; `removeLoanItem`
// nimmt NUR die Vorgangs-Sperre und wartet nie auf eine Stück-Sperre, kann also
// keinen Zyklus schließen. `createLoanRequest`/`createLoan` nehmen ausschließlich
// Stück-Sperren. Damit ist die Reihenfolge global konsistent — kein Deadlock.
export const LOAN_ITEMS_LOCK_NS = 0x4c49;

/**
 * Öffentliche Entleih-Anfrage anlegen (status='requested' + Status-Token) —
 * reserviert 1..n konkrete Einheiten und legt den PFLICHT-Studierendenausweis
 * als internen Anhang am Leit-Stück ab.
 *
 * Alles-oder-nichts: Die Ausweis-Datei wird vor der Transaktion geschrieben
 * (das Dateisystem ist nicht transaktional), die Anhang-Zeile entsteht INNERHALB
 * derselben Transaktion wie Vorgang, Einheiten und Tracking-Karte. Scheitert
 * irgendetwas davon, rollt die Transaktion zurück und die Datei wird wieder
 * gelöscht — es bleibt weder ein Vorgang ohne Ausweis noch eine verwaiste Datei.
 */
export async function createLoanRequest(
  units: LoanUnit[],
  rawData: LoanInput,
  studentCard: { filename: string; relPath: string; mime: string; size: number; sha256?: string },
): Promise<{ id: number; token: string }> {
  const data = normalizeLoanInput(rawData);
  const totalQty = units.reduce((s, u) => s + u.quantity, 0);
  const leadItemId = units[0].itemId;

  try {
    data.borrowerEmail = emailAddressSchema.parse(rawData.borrowerEmail);
    for (let attempt = 0; attempt < 5; attempt++) {
      const token = generateToken();
      try {
        return await db.transaction(async (tx) => {
          // Gegen Überbuchung serialisieren; die Locks enden mit der Transaktion.
          // ALLE beteiligten Stücke sperren, nicht nur das Leit-Stück (siehe
          // loanRequestLockIds) — sonst reservieren zwei gleichzeitige Anfragen
          // mit verschiedenen Leit-Stücken dieselbe Menge doppelt.
          for (const lockItemId of loanRequestLockIds(units)) {
            await tx.execute(
              sql`SELECT pg_advisory_xact_lock(${LOAN_REQUEST_LOCK_NS}, ${lockItemId})`,
            );
          }
          // Inventar weiterhin öffentlich und nicht im Papierkorb: unter Zeilensperre, damit ein
          // gleichzeitiges Verbergen oder Löschen keine Anfrage mehr durchlässt.
          const boardIds = [...new Set((await tx.select({ boardId: inventoryItems.boardId }).from(inventoryItems)
            .where(trashAnd(activeRows.inventoryItems, inArray(inventoryItems.id, units.map((u) => u.itemId))))).map((row) => row.boardId))];
          const publicBoards = boardIds.length ? await tx.select({ id: inventoryBoards.id }).from(inventoryBoards)
            .where(trashAnd(activeRows.inventoryBoards, and(inArray(inventoryBoards.id, boardIds), eq(inventoryBoards.isPublic, true)))).for("share") : [];
          if (!boardIds.length || publicBoards.length !== boardIds.length) throw new LoanCapacityError();
          // Verfügbarkeit INNERHALB der Sperren erneut prüfen — die Werte aus der
          // Server-Action können zwischenzeitlich veraltet sein.
          const free = await getFreeQuantities(
            units.map((u) => u.itemId),
            { tx },
          );
          for (const u of units) {
            if (u.quantity > (free.get(u.itemId) ?? 0)) {
              throw new LoanCapacityError();
            }
          }

          const [row] = await tx
            .insert(inventoryLoans)
            .values({
              itemId: leadItemId,
              status: "requested",
              token,
              createdBy: null,
              requestedQuantity: totalQty,
              ...data,
            })
            .returning({ id: inventoryLoans.id, createdAt: inventoryLoans.createdAt });
          await tx.insert(inventoryLoanItems).values(
            units.map((u) => ({
              loanId: row.id,
              itemId: u.itemId,
              quantity: u.quantity,
            })),
          );
          // Ausweis am Leit-Stück, fest an diesen Vorgang gebunden. `uploadedBy`
          // bleibt NULL (öffentlicher Upload, kein interner Nutzer).
          const [ausweis] = await tx.insert(inventoryAttachments).values({
            itemId: leadItemId,
            loanId: row.id,
            kind: "student_card",
            filename: studentCard.filename,
            path: studentCard.relPath,
            mime: studentCard.mime,
            size: studentCard.size,
            uploadedBy: null,
          }).returning();
          await logFileEvent(tx, { ...inventoryFileFields(ausweis), action: "upload", actor: PUBLIC_ACTOR, sha256: studentCard.sha256 ?? null, details: { source: "public", loanRequest: true } });
          await maybeCreateTrackingCard(tx, units, row.id, {
            borrower: data.borrower,
            borrowerEmail:data.borrowerEmail,
          purpose: data.purpose,
          });
          const requestedItems = await tx.select({ name: inventoryItems.name, boardId: inventoryItems.boardId }).from(inventoryItems).where(trashAnd(activeRows.inventoryItems, inArray(inventoryItems.id, units.map(unit => unit.itemId))));
          await queueConfirmation(tx, "inventory", requestedItems[0].boardId, data.borrowerEmail!, { title: `Ausleihanfrage: ${requestedItems.map(item => item.name).join(", ")} (${totalQty} Stück)`, applicant: data.borrower, receivedAt: row.createdAt.toISOString(), statusLink: token });
          return { id: row.id, token };
        });
      } catch (e) {
        if (isTokenConflict(e)) continue;
        throw e;
      }
    }
    throw new Error("Konnte keinen eindeutigen Token erzeugen.");
  } catch (e) {
    // Nichts ist committet → die bereits geschriebene Ausweis-Datei entfernen.
    await deleteStoredFile(studentCard.relPath);
    throw e;
  }
}

// Zustände einer noch nicht angenommenen/abgeschlossenen Anfrage.
export const PENDING_LOAN_STATUSES = [
  "requested",
  "contract_provided",
  "contract_signed",
] as const;
/** Zustände, in denen die Stückzuordnung eines Vorgangs noch geändert werden darf. */
const MUTABLE_LOAN_STATUSES: readonly string[] = [...PENDING_LOAN_STATUSES, "active"];

// Namespace für den Transaktions-Advisory-Lock, der Sync-Aufrufe je Karte
// serialisiert (pg_advisory_xact_lock(ns, cardId)); "LS" = Loan Sync.
export const LOAN_SYNC_LOCK_NS = 0x4c53;

/**
 * Aufgabentracking (kartengeführt): Bewegt sich die verknüpfte Karte, wird der
 * Vorgangsstatus daraus abgeleitet. Erreicht die Karte die „ausgeliehen"-Spalte
 * des Inventar-Boards → Vorgang active (Gegenstand entliehen); erreicht sie die
 * „zurückgegeben"-Spalte → Vorgang returned (Gegenstand wieder verfügbar).
 * No-op, wenn die Karte zu keinem Vorgang gehört oder keine Trigger gesetzt sind.
 *
 * Nebenläufigkeit: Zwei gleichzeitige gegenläufige Moves DERSELBEN Karte werden
 * per Transaktions-Advisory-Lock (je cardId) serialisiert. Innerhalb der Sperre
 * wird der AKTUELLE Kartenstatus frisch gelesen (statt dem übergebenen `statusId`
 * zu vertrauen), damit die zuletzt committete Kartenposition maßgeblich ist und
 * Karte/Vorgang konsistent bleiben. `statusId` dient nur noch als Hinweis.
 */
export async function syncLoanFromCard(
  cardId: number,
  _statusId: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    // Serialisieren; Lock wird am Transaktionsende automatisch freigegeben.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${LOAN_SYNC_LOCK_NS}, ${cardId})`,
    );

    const [loan] = await tx
      .select({ id: inventoryLoans.id, itemId: inventoryLoans.itemId, status: inventoryLoans.status })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.cardId, cardId)))
      .limit(1);
    // Endzustände sind endgültig: Eine liegengebliebene Tracking-Karte eines
    // abgelehnten/zurückgezogenen Vorgangs darf ihn in KEINEM Zweig wieder
    // beleben (sonst „returned"/„active" oder zurück auf „Vertrag bereitgestellt"
    // samt erneutem öffentlichem Vertrags-Upload über den alten Status-Link).
    if (!loan || loan.status === "rejected" || loan.status === "withdrawn") return;

    // Aktuellen Kartenstatus frisch lesen (maßgeblich für die Ableitung).
    const [card] = await tx
      .select({ statusId: cards.statusId })
      .from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
      .limit(1);
    if (!card) return;
    const curStatus = card.statusId;

    const [cfg] = await tx
      .select({
        activeId: inventoryBoards.loanActiveStatusId,
        returnedId: inventoryBoards.loanReturnedStatusId,
      })
      .from(inventoryItems)
      .innerJoin(inventoryBoards, trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId)))
      .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
      .limit(1);
    if (!cfg) return;

    if (cfg.returnedId != null && curStatus === cfg.returnedId) {
      // Rückgabe: nur wenn noch nicht zurückgegeben.
      await tx
        .update(inventoryLoans)
        .set({ status: "returned", returnedAt: new Date() })
        .where(
          and(
            eq(inventoryLoans.id, loan.id),
            isNull(inventoryLoans.returnedAt),
            notInArray(inventoryLoans.status, ["rejected", "withdrawn"]),
          ),
        );
    } else if (cfg.activeId != null && curStatus === cfg.activeId) {
      // Ausgeliehen: aus einem Pending-Zustand (Anfrage → Ausleihe) ODER zurück
      // aus „zurückgegeben". Karte in der Aktiv-Spalte = Gegenstand entliehen ⇒
      // Vorgang aktiv, `returnedAt` zurücksetzen (Kartenposition ist maßgeblich).
      // Bereits aktive Vorgänge bleiben unberührt (No-op).
      await tx
        .update(inventoryLoans)
        .set({ status: "active", returnedAt: null })
        .where(
          and(
            eq(inventoryLoans.id, loan.id),
            or(
              inArray(inventoryLoans.status, [...PENDING_LOAN_STATUSES]),
              isNotNull(inventoryLoans.returnedAt),
            ),
          ),
        );
    } else if (cfg.activeId != null) {
      // Karte in einer Vor-Ausleihe-Spalte (weder „ausgeliehen" noch
      // „zurückgegeben"). War der Vorgang aber fälschlich schon aktiv/
      // zurückgegeben (z. B. Karte versehentlich auf „in Ausleihe" gezogen und
      // danach korrigiert), setzen wir ihn auf „Vertrag bereitgestellt" zurück —
      // damit der Entleiher den Vertrag weiterhin einreichen kann. Den normalen
      // Vertragsfortschritt (requested/contract_provided/contract_signed) rühren
      // wir NICHT an (WHERE-Guard auf active/returned).
      await tx
        .update(inventoryLoans)
        .set({ status: "contract_provided", returnedAt: null })
        .where(
          and(
            eq(inventoryLoans.id, loan.id),
            inArray(inventoryLoans.status, ["active", "returned"]),
          ),
        );
    }
  });
}

export type LoanCardProgress = {
  boardId: number;
  columns: { id: number; name: string }[];
  currentStatusId: number;
  currentName: string;
  archived: boolean;
};

/**
 * Spalten-Fortschritt der verknüpften Karte (für die öffentliche Statusseite):
 * alle Board-Spalten in Reihenfolge + die aktuelle. NULL, wenn keine Karte.
 */
export async function getLoanCardProgress(
  cardId: number,
): Promise<LoanCardProgress | null> {
  const [card] = await db
    .select({
      statusId: cards.statusId,
      boardId: cards.boardId,
      archivedAt: cards.archivedAt,
    })
    .from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
    .limit(1);
  if (!card) return null;
  const columns = await db
    .select({ id: boardStatuses.id, name: boardStatuses.name })
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, card.boardId)))
    .orderBy(asc(boardStatuses.position));
  const current = columns.find((c) => c.id === card.statusId);
  return {
    boardId: card.boardId,
    columns,
    currentStatusId: card.statusId,
    currentName: current?.name ?? "",
    archived: card.archivedAt != null,
  };
}

/**
 * Prüft unter den Stück-Sperren (`LOAN_REQUEST_LOCK_NS`, aufsteigend — dieselbe
 * Reihenfolge wie Anfrage/Anlage), ob alle Einheiten eines Vorgangs noch frei
 * sind. Offene Anfragen reservieren keinen Bestand; erst die Aktivierung belegt
 * ihn. Ohne diese Prüfung ließen sich zwei Anfragen auf denselben Bestand
 * nacheinander oder gleichzeitig aktivieren (Überbuchung). Nicht entleihbare
 * oder defekte/verlorene Stücke haben freie Menge 0 und blockieren ebenfalls.
 * Der Vorgang selbst darf zu diesem Zeitpunkt noch nicht als verliehen zählen.
 */
async function lockAndCheckLoanCapacity(tx: Tx, loanId: number): Promise<boolean> {
  const readUnits = () => tx
    .select({ itemId: inventoryLoanItems.itemId, quantity: inventoryLoanItems.quantity })
    .from(inventoryLoanItems)
    .where(eq(inventoryLoanItems.loanId, loanId));
  const preview = await readUnits();
  if (!preview.length) return false;
  const locked = loanRequestLockIds(preview);
  for (const lockItemId of locked) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_REQUEST_LOCK_NS}, ${lockItemId})`);
  }
  // Danach die Vorgangs-Sperre (verbindliche Reihenfolge: Stücke, dann Vorgang) und die Stücke
  // frisch lesen: Ein paralleles `addLoanItem` hätte sonst ein ungesperrtes Stück ergänzen können,
  // das eine dritte Anfrage gleichzeitig vergibt. Kam ein Stück hinzu, wird abgelehnt (neu versuchen).
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_ITEMS_LOCK_NS}, ${loanId})`);
  const units = await readUnits();
  if (!units.length || loanRequestLockIds(units).some((id) => !locked.includes(id))) return false;
  const free = await getFreeQuantities(units.map((u) => u.itemId), { tx });
  return units.every((u) => u.quantity <= (free.get(u.itemId) ?? 0));
}

/**
 * Anfrage annehmen → laufender Vorgang. Nur mit unterschriebenem Vertrag und
 * nur ohne Tracking-Karte (kartengeführt aktiviert allein die Kartenspalte).
 * Wirft `LoanCapacityError`, wenn der Bestand inzwischen vergeben ist.
 */
export async function approveLoan(loanId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const [loan] = await tx
      .select({ status: inventoryLoans.status, cardId: inventoryLoans.cardId })
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .for("update");
    if (!loan || loan.status !== "contract_signed" || loan.cardId != null) return;
    if (!(await lockAndCheckLoanCapacity(tx, loanId))) throw new LoanCapacityError();
    await tx
      .update(inventoryLoans)
      .set({ status: "active" })
      .where(
        and(
          eq(inventoryLoans.id, loanId),
          eq(inventoryLoans.status, "contract_signed"),
          isNull(inventoryLoans.cardId),
        ),
      );
  });
}

/**
 * Vor dem Verschieben einer Tracking-Karte (innerhalb derselben Transaktion,
 * die die Karte sperrt und verschiebt): Erreicht die Karte die „in Ausleihe"-
 * Spalte, muss der Bestand des Vorgangs unter den Stück-Sperren noch frei sein
 * — sonst würde die Kartenposition denselben Bestand ein zweites Mal belegen.
 * Gibt eine Fehlermeldung zurück (Verschieben wird abgelehnt) oder null.
 * Endzustände (abgelehnt/zurückgezogen) belegen nie Bestand und sind frei.
 */
export async function loanCardMoveError(tx: Tx, cardId: number, targetStatusId: number): Promise<string | null> {
  const [loan] = await tx
    .select({ id: inventoryLoans.id, itemId: inventoryLoans.itemId, status: inventoryLoans.status })
    .from(inventoryLoans)
    .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.cardId, cardId)))
    .limit(1);
  if (!loan || loan.status === "rejected" || loan.status === "withdrawn") return null;
  const [cfg] = await tx
    .select({ activeId: inventoryBoards.loanActiveStatusId })
    .from(inventoryItems)
    .innerJoin(inventoryBoards, trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId)))
    .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
    .limit(1);
  if (cfg?.activeId == null || cfg.activeId !== targetStatusId) return null;
  const [card] = await tx.select({ statusId: cards.statusId }).from(cards).where(eq(cards.id, cardId)).limit(1);
  if (card?.statusId === cfg.activeId) return null; // zählt bereits als verliehen
  return (await lockAndCheckLoanCapacity(tx, loan.id))
    ? null
    : "Nicht genug freier Bestand: Mindestens ein Stück dieses Vorgangs ist bereits verliehen oder nicht entleihbar.";
}

/**
 * Anfrage ablehnen (jederzeit vor der Annahme möglich). Serialisiert wie `withdrawLoan`
 * über `LOAN_SYNC_LOCK_NS` + Kartensperre mit Tracking-Kartenbewegungen nach „in Ausleihe“,
 * damit der Bestand nie freigegeben wird, während die Karte bereits verliehen steht.
 */
export async function rejectLoan(
  loanId: number,
  actorUserId: number | null = null,
  sessionVersion?: number,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [pre] = await tx
      .select({ cardId: inventoryLoans.cardId, boardId: inventoryItems.boardId })
      .from(inventoryLoans)
      .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryLoans.itemId))
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
      .limit(1);
    if (!pre) return;
    if (pre.cardId != null) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_SYNC_LOCK_NS}, ${pre.cardId})`);
      const [card] = await tx.select({ statusId: cards.statusId }).from(cards).where(eq(cards.id, pre.cardId)).for("update");
      const [cfg] = await tx
        .select({ activeId: inventoryBoards.loanActiveStatusId, returnedId: inventoryBoards.loanReturnedStatusId })
        .from(inventoryBoards)
        .where(eq(inventoryBoards.id, pre.boardId));
      if (card && cfg && (card.statusId === cfg.activeId || card.statusId === cfg.returnedId)) return;
    }
    if (actorUserId != null && !(await lockLiveInventoryWriter(tx, actorUserId, pre.boardId, sessionVersion))) {
      throw new InventoryForbiddenError("Kein Schreibzugriff auf dieses Inventar.");
    }
    await tx
      .update(inventoryLoans)
      .set({ status: "rejected" })
      .where(
        and(
          eq(inventoryLoans.id, loanId),
          pre.cardId == null ? isNull(inventoryLoans.cardId) : eq(inventoryLoans.cardId, pre.cardId),
          activeRows.inventoryLoans,
          inArray(inventoryLoans.status, [...PENDING_LOAN_STATUSES]),
        ),
      );
  });
}

/**
 * Anfrage vom Einreicher zurückziehen (öffentlich). Serialisiert mit Kartenbewegungen und
 * `syncLoanFromCard` (Kartensperre, Sync-Sperre): Steht die Tracking-Karte bereits in der
 * Ausleih- oder Rückgabespalte, ist die Ausleihe angenommen und der Rückzug unwirksam —
 * sonst würde der Bestand freigegeben, während die Karte „in Ausleihe“ steht.
 */
export async function withdrawLoan(loanId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [pre] = await tx.select({ cardId: inventoryLoans.cardId }).from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)));
    if (!pre) return false;
    if (pre.cardId != null) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOAN_SYNC_LOCK_NS}, ${pre.cardId})`);
      const [card] = await tx.select({ statusId: cards.statusId }).from(cards).where(eq(cards.id, pre.cardId)).for("update");
      const [cfg] = await tx.select({ activeId: inventoryBoards.loanActiveStatusId, returnedId: inventoryBoards.loanReturnedStatusId })
        .from(inventoryLoans)
        .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryLoans.itemId))
        .innerJoin(inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId))
        .where(eq(inventoryLoans.id, loanId));
      if (card && cfg && (card.statusId === cfg.activeId || card.statusId === cfg.returnedId)) return false;
    }
    const updated = await tx
      .update(inventoryLoans)
      .set({ status: "withdrawn" })
      .where(
        and(
          eq(inventoryLoans.id, loanId),
          pre.cardId == null ? isNull(inventoryLoans.cardId) : eq(inventoryLoans.cardId, pre.cardId),
          activeRows.inventoryLoans,
          inArray(inventoryLoans.status, [...PENDING_LOAN_STATUSES]),
        ),
      )
      .returning({ id: inventoryLoans.id });
    return updated.length > 0;
  });
}

/** Auto: Vertrag bereitgestellt (intern hochgeladen). */
export async function advanceLoanToContractProvided(
  loanId: number,
  executor: Pick<typeof db, "update"> = db,
): Promise<void> {
  await executor
    .update(inventoryLoans)
    .set({ status: "contract_provided" })
    .where(
      and(
        eq(inventoryLoans.id, loanId),
        eq(inventoryLoans.status, "requested"),
      ),
    );
}

/**
 * Sperrt einen Leihvorgang (und seine Tracking-Karte in derselben Reihenfolge wie
 * `withdrawLoan` / `syncLoanFromCard`) für öffentliche Vertragsaktionen (Upload/Einsenden).
 * Gibt null zurück, wenn der Vorgang nicht mehr in der Vertragsphase liegt oder die
 * Tracking-Karte bereits in Ausleihe/Rückgabe steht.
 */
export async function lockLoanForPublicContractTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  loanId: number,
): Promise<{ id: number; itemId: number; cardId: number | null; status: string } | null> {
  const [pre] = await tx
    .select({ cardId: inventoryLoans.cardId })
    .from(inventoryLoans)
    .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, loanId)))
    .limit(1);
  if (!pre) return null;
  if (pre.cardId != null) {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${LOAN_SYNC_LOCK_NS}, ${pre.cardId})`,
    );
    const [card] = await tx
      .select({ statusId: cards.statusId })
      .from(cards)
      .where(eq(cards.id, pre.cardId))
      .for("update");
    const [cfg] = await tx
      .select({
        activeId: inventoryBoards.loanActiveStatusId,
        returnedId: inventoryBoards.loanReturnedStatusId,
      })
      .from(inventoryLoans)
      .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryLoans.itemId))
      .innerJoin(inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId))
      .where(eq(inventoryLoans.id, loanId));
    if (card && cfg && (card.statusId === cfg.activeId || card.statusId === cfg.returnedId)) {
      return null;
    }
  }
  const [locked] = await tx
    .select({
      id: inventoryLoans.id,
      itemId: inventoryLoans.itemId,
      cardId: inventoryLoans.cardId,
      status: inventoryLoans.status,
    })
    .from(inventoryLoans)
    .where(
      and(
        eq(inventoryLoans.id, loanId),
        pre.cardId == null ? isNull(inventoryLoans.cardId) : eq(inventoryLoans.cardId, pre.cardId),
        activeRows.inventoryLoans,
        inArray(inventoryLoans.status, ["requested", "contract_provided"]),
      ),
    )
    .for("update")
    .limit(1);
  return locked ?? null;
}

/**
 * Entleiher sendet den Vertrag ein (öffentlich, token-gesichert): Vorgang auf
 * „Vertrag unterschrieben" setzen UND — falls kartengeführt — die verknüpfte
 * Karte in die „Vertrag unterschrieben"-Spalte des Leihboards bewegen, damit der
 * kartenbasierte öffentliche Status-Stepper mitzieht. No-op, wenn der Vorgang
 * nicht (mehr) in der Vertragsphase ist oder keine vom Entleiher hochgeladene
 * Vertragsdatei mehr vorliegt. Gibt zurück, ob etwas passiert ist.
 */
export async function submitLoanContract(loanId: number): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const locked = await lockLoanForPublicContractTx(tx, loanId);
    if (!locked) return false;

    // Unter Sperre erneut prüfen: Wurde der hochgeladene Vertrag inzwischen intern gelöscht,
    // darf der Vorgang nicht ohne unterschriebene Datei nach „contract_signed" springen.
    const [signedFile] = await tx
      .select({ id: inventoryAttachments.id })
      .from(inventoryAttachments)
      .where(
        and(
          activeRows.inventoryAttachments,
          eq(inventoryAttachments.loanId, loanId),
          eq(inventoryAttachments.kind, "loan_contract"),
          isNull(inventoryAttachments.uploadedBy),
        ),
      )
      .limit(1);
    if (!signedFile) return false;

    // 1) Vorgangsstatus weiterstellen.
    await tx
      .update(inventoryLoans)
      .set({ status: "contract_signed" })
      .where(eq(inventoryLoans.id, loanId));

    // 2) Kartengeführt: Karte NUR aus der Quell-Spalte („Vertrag bereitgestellt")
    //    in die Ziel-Spalte („Vertrag unterschrieben") bewegen — Quell-Gate wie
    //    beim Quittungs-Von→Nach-Zug. Steht die Karte woanders (früher/später),
    //    wird nichts bewegt (nie rückwärts, kein Überspringen).
    const cardId = locked.cardId;
    if (cardId == null) return true;
    const [card] = await tx
      .select({ id: cards.id, boardId: cards.boardId })
      .from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
      .limit(1);
    if (!card) return true;
    const cols = await tx
      .select({ id: boardStatuses.id, name: boardStatuses.name })
      .from(boardStatuses)
      .where(
        trashAnd(activeRows.boardStatuses, and(
          eq(boardStatuses.boardId, card.boardId),
          inArray(boardStatuses.name, [
            LOAN_CONTRACT_PROVIDED_COLUMN,
            LOAN_CONTRACT_SIGNED_COLUMN,
          ]),
        )),
      );
    const from = cols.find((c) => c.name === LOAN_CONTRACT_PROVIDED_COLUMN);
    const to = cols.find((c) => c.name === LOAN_CONTRACT_SIGNED_COLUMN);
    if (!from || !to) return true;
    const [maxRow] = await tx
      .select({ m: sql<number>`coalesce(max(${cards.position}), -1)` })
      .from(cards)
      .where(
        trashAnd(activeRows.cards, and(
          eq(cards.boardId, card.boardId),
          eq(cards.statusId, to.id),
          isNull(cards.archivedAt),
        )),
      );
    // Quell-Gate als Compare-and-Swap in der WHERE-Klausel: Die Spalte wird im
    // selben Schritt geprüft und gesetzt. Ein zwischenzeitlicher Kartenzug
    // (der auf dieselbe Sperre wartet) trifft danach auf `statusId != from.id`
    // und bewegt nichts.
    const moved = await tx
      .update(cards)
      .set({
        statusId: to.id,
        position: (maxRow?.m ?? -1) + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(cards.id, card.id), eq(cards.statusId, from.id)))
      .returning({ id: cards.id });
    // Aktivitätseintrag nur, wenn die Karte tatsächlich bewegt wurde — sonst
    // stünde in der Historie ein Statuswechsel, den es nie gab.
    if (moved.length) {
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: null,
        type: "status",
        detail: "Vertrag vom Entleiher eingesendet → Vertrag unterschrieben",
      });
    }
    return true;
  });
}

export type BoardLoanCard = {
  loanId: number;
  cardId: number;
  kanbanBoardId: number;
  columnId: number;
  columnName: string;
  columnPosition: number;
  borrower: string;
  itemName: string;
  endDate: string | null;
};

/**
 * Laufende, kartengeführte Leihvorgänge eines Inventar-Boards inkl. aktueller
 * Kanban-Spalte — für die kompakte „Laufende Vorgänge"-Übersicht. Ohne
 * zurückgegebene/abgelehnte/zurückgezogene und ohne archivierte Karten.
 */
export async function listInventoryBoardLoanCards(
  inventoryBoardId: number,
): Promise<BoardLoanCard[]> {
  const rows = await db
    .select({
      loanId: inventoryLoans.id,
      cardId: cards.id,
      kanbanBoardId: cards.boardId,
      columnId: boardStatuses.id,
      columnName: boardStatuses.name,
      columnPosition: boardStatuses.position,
      borrower: inventoryLoans.borrower,
      itemName: inventoryItems.name,
      endDate: inventoryLoans.endDate,
    })
    .from(inventoryLoans)
    .innerJoin(inventoryItems, trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, inventoryLoans.itemId)))
    .innerJoin(cards, trashAnd(activeRows.cards, eq(cards.id, inventoryLoans.cardId)))
    .innerJoin(boardStatuses, trashAnd(activeRows.boardStatuses, eq(boardStatuses.id, cards.statusId)))
    .where(
      trashAnd(activeRows.inventoryLoans, and(
        eq(inventoryItems.boardId, inventoryBoardId),
        isNull(cards.archivedAt),
        inArray(inventoryLoans.status, [
          "requested",
          "contract_provided",
          "contract_signed",
          "active",
        ]),
      )),
    )
    .orderBy(asc(boardStatuses.position), desc(inventoryLoans.createdAt));
  return rows;
}

/**
 * Anzahl laufender Vorgänge eines Inventar-Boards OHNE verknüpfte Karte — z. B.
 * weil (noch) kein Ziel-Board gesetzt ist. Als Hinweis, damit solche Vorgänge
 * nicht unsichtbar werden.
 */
export async function countUntrackedLoans(
  inventoryBoardId: number,
): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(inventoryLoans)
    .innerJoin(inventoryItems, trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, inventoryLoans.itemId)))
    .where(
      trashAnd(activeRows.inventoryLoans, and(
        eq(inventoryItems.boardId, inventoryBoardId),
        isNull(inventoryLoans.cardId),
        inArray(inventoryLoans.status, [
          "requested",
          "contract_provided",
          "contract_signed",
          "active",
        ]),
      )),
    );
  return row?.n ?? 0;
}

export async function getLoanByToken(
  token: string,
): Promise<InventoryLoan | undefined> {
  if (!isValidStatusToken(token)) return undefined;
  try {
    const [row] = await db
      .select()
      .from(inventoryLoans)
      .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.token, token)))
      .limit(1);
    return row;
  } catch (e) {
    // Token ist Query-Parameter → nie im Fehlertext weiterreichen (Logs).
    throw dbErrorWithoutParams(e, "loan-status-loader");
  }
}

export type ActiveLoan = {
  borrower: string;
  startDate: string | null;
  endDate: string | null;
  // Summe der aktuell verliehenen Menge dieses Gegenstands (über alle laufenden
  // Vorgänge). Für Einzel-/Gruppen-Stücke 1; für Mengen-Gegenstände die Summe.
  lentQuantity: number;
};

/**
 * Aktuell entliehene Stücke — Grundregel: ein Stück ist NUR dann entliehen,
 * wenn seine Vorgangs-Karte gerade in der „ausgeliehen"-Spalte (in Ausleihe)
 * des Inventar-Boards liegt. Verlässt die Karte diese Spalte, ist das Stück
 * sofort wieder verfügbar (nicht am Vorgangsstatus „festgeklebt").
 *
 * Fallback ohne Aufgabentracking (kein Ziel-Board/keine Karte oder keine
 * Trigger-Spalte gesetzt): der klassische Status 'active' (nicht zurückgegeben).
 *
 * Angefragte/in Vertragsverhandlung befindliche Vorgänge (`requested`,
 * `contract_provided`, `contract_signed`) belegen bewusst NICHTS — erst die
 * Ausleihe selbst reserviert Bestand.
 *
 * `opts.excludeLoanId` blendet einen Vorgang aus (→ „von ANDEREN belegt"), damit
 * die freie Restmenge für genau diesen Vorgang berechnet werden kann, ohne dass
 * er sich selbst blockiert. `opts.tx` erlaubt den Aufruf innerhalb einer
 * Transaktion (identische Abfrage, damit die Belegt-Definition nicht divergiert).
 */
export async function getActiveLoanMap(
  itemIds: number[],
  opts: { excludeLoanId?: number; tx?: Tx } = {},
): Promise<Map<number, ActiveLoan>> {
  if (!itemIds.length) return new Map();
  const exec = opts.tx ?? db;
  const rows = await exec
    .select({
      itemId: inventoryLoanItems.itemId,
      quantity: inventoryLoanItems.quantity,
      borrower: inventoryLoans.borrower,
      startDate: inventoryLoans.startDate,
      endDate: inventoryLoans.endDate,
      createdAt: inventoryLoans.createdAt,
    })
    .from(inventoryLoanItems)
    .innerJoin(inventoryLoans, trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.id, inventoryLoanItems.loanId)))
    .innerJoin(inventoryItems, trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, inventoryLoanItems.itemId)))
    .innerJoin(inventoryBoards, trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId)))
    .leftJoin(cards, trashAnd(activeRows.cards, eq(cards.id, inventoryLoans.cardId)))
    .where(
      and(
        inArray(inventoryLoanItems.itemId, itemIds),
        // Eigenen Vorgang ausblenden (freie Restmenge FÜR diesen Vorgang).
        opts.excludeLoanId != null
          ? ne(inventoryLoans.id, opts.excludeLoanId)
          : undefined,
        or(
          // Kartengeführt: Karte liegt in der „ausgeliehen"-Spalte. Allein die
          // Kartenposition zählt — auch wenn `returnedAt` noch gesetzt ist: Wird
          // die Karte aus „Zurückgegeben" zurückgezogen, löscht `syncLoanFromCard`
          // `returnedAt` erst in einer eigenen Transaktion nach dem Commit der
          // Verschiebung. Dazwischen (Sperren bereits frei) dürfte sonst ein
          // zweiter Vorgang denselben Bestand belegen.
          //
          // Die Endzustände `rejected`/`withdrawn` sind ausgenommen: Sie
          // erreicht `syncLoanFromCard` nicht mehr (sein UPDATE ist auf
          // PENDING_LOAN_STATUSES beschränkt), und weder `withdrawLoan` noch
          // `rejectLoan` räumen die Tracking-Karte weg. Landet so eine
          // liegengebliebene Karte danach in der Aktiv-Spalte, galt die Menge
          // sonst dauerhaft als verliehen, ohne dass ein Statuswechsel das je
          // korrigiert hätte — der Gegenstand wäre für immer „vergriffen".
          and(
            isNotNull(inventoryBoards.loanActiveStatusId),
            isNotNull(inventoryLoans.cardId),
            eq(cards.statusId, inventoryBoards.loanActiveStatusId),
            notInArray(inventoryLoans.status, ["rejected", "withdrawn"]),
          ),
          // Fallback: klassischer aktiver Vorgang ohne Karten-Trigger.
          and(
            or(
              isNull(inventoryBoards.loanActiveStatusId),
              isNull(inventoryLoans.cardId),
            ),
            eq(inventoryLoans.status, "active"),
            isNull(inventoryLoans.returnedAt),
          ),
        ),
      ),
    )
    .orderBy(desc(inventoryLoans.createdAt));
  // Nach createdAt DESC sortiert → das erste Vorkommen je Gegenstand ist der
  // jüngste Vorgang (liefert borrower/Datum); weitere laufende Vorgänge desselben
  // Mengen-Gegenstands summieren nur noch die verliehene Menge dazu.
  const map = new Map<number, ActiveLoan>();
  for (const r of rows) {
    const existing = map.get(r.itemId);
    if (existing) {
      existing.lentQuantity += r.quantity;
    } else {
      map.set(r.itemId, {
        borrower: r.borrower,
        startDate: r.startDate,
        endDate: r.endDate,
        lentQuantity: r.quantity,
      });
    }
  }
  return map;
}

/**
 * Freie (noch verleihbare) Menge je Gegenstand: `quantity` − aktuell verliehen.
 * Nicht entleihbare sowie defekte/verlorene Stücke liefern 0 — sie zählen nie
 * als verfügbar.
 *
 * Mit `excludeLoanId` wird die noch ZUSÄTZLICH buchbare Menge FÜR diesen
 * Vorgang berechnet: sein eigener Anteil zählt nicht als fremd-belegt, dafür
 * wird die ihm bereits zugeordnete Menge abgezogen. Dadurch stimmt das Ergebnis
 * einheitlich, egal ob der Vorgang schon läuft (dann steckt seine Menge in
 * `getActiveLoanMap`) oder noch angefragt ist (dann nicht).
 */
export async function getFreeQuantities(
  itemIds: number[],
  opts: { excludeLoanId?: number; tx?: Tx } = {},
): Promise<Map<number, number>> {
  if (!itemIds.length) return new Map();
  const exec = opts.tx ?? db;

  const items = await exec
    .select({
      id: inventoryItems.id,
      quantity: inventoryItems.quantity,
      lendable: inventoryItems.lendable,
      condition: inventoryItems.condition,
    })
    .from(inventoryItems)
    .where(trashAnd(activeRows.inventoryItems, inArray(inventoryItems.id, itemIds)));

  const lentByOthers = await getActiveLoanMap(itemIds, opts);

  const attached = new Map<number, number>();
  if (opts.excludeLoanId != null) {
    const rows = await exec
      .select({
        itemId: inventoryLoanItems.itemId,
        quantity: inventoryLoanItems.quantity,
      })
      .from(inventoryLoanItems)
      .where(
        and(
          eq(inventoryLoanItems.loanId, opts.excludeLoanId),
          inArray(inventoryLoanItems.itemId, itemIds),
        ),
      );
    for (const r of rows) attached.set(r.itemId, r.quantity);
  }

  const map = new Map<number, number>();
  for (const it of items) {
    if (!it.lendable || it.condition !== "active") {
      map.set(it.id, 0);
      continue;
    }
    const lent = lentByOthers.get(it.id)?.lentQuantity ?? 0;
    const own = attached.get(it.id) ?? 0;
    map.set(it.id, Math.max(0, it.quantity - lent - own));
  }
  return map;
}

// ---------------------------------------------------------------------------
// Mängel
// ---------------------------------------------------------------------------

export type DefectView = InventoryDefect & { creatorName: string | null };

export async function listDefects(itemId: number): Promise<DefectView[]> {
  const rows = await db
    .select({ d: inventoryDefects, creatorName: users.username })
    .from(inventoryDefects)
    .leftJoin(users, eq(users.id, inventoryDefects.createdBy))
    .where(eq(inventoryDefects.itemId, itemId))
    .orderBy(desc(inventoryDefects.createdAt));
  return rows.map((r) => ({ ...r.d, creatorName: r.creatorName }));
}

export async function getDefectById(
  defectId: number,
): Promise<InventoryDefect | undefined> {
  if (!isDbId(defectId)) return undefined;
  const [row] = await db
    .select()
    .from(inventoryDefects)
    .where(eq(inventoryDefects.id, defectId))
    .limit(1);
  return row;
}

export async function createDefect(
  itemId: number,
  createdBy: number | null,
  description: string,
): Promise<number> {
  const [row] = await db
    .insert(inventoryDefects)
    .values({ itemId, createdBy, description })
    .returning({ id: inventoryDefects.id });
  return row.id;
}

/** Mangel auf behoben/offen setzen. */
export async function setDefectResolved(
  defectId: number,
  resolved: boolean,
): Promise<void> {
  await db
    .update(inventoryDefects)
    .set({ resolvedAt: resolved ? new Date() : null })
    .where(eq(inventoryDefects.id, defectId));
}

export async function deleteDefect(defectId: number): Promise<void> {
  await db.delete(inventoryDefects).where(eq(inventoryDefects.id, defectId));
}

/** Anzahl offener Mängel je Gegenstand — für die Liste. */
export async function getOpenDefectCountMap(
  itemIds: number[],
): Promise<Map<number, number>> {
  if (!itemIds.length) return new Map();
  const rows = await db
    .select({
      itemId: inventoryDefects.itemId,
      count: sql<number>`count(*)::int`,
    })
    .from(inventoryDefects)
    .where(
      and(
        inArray(inventoryDefects.itemId, itemIds),
        isNull(inventoryDefects.resolvedAt),
      ),
    )
    .groupBy(inventoryDefects.itemId);
  return new Map(rows.map((r) => [r.itemId, r.count]));
}
