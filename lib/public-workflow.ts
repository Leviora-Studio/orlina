import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { and, eq, max, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boardCardFields, boards, boardStatuses, cards } from "@/lib/db/schema";
import { MAX_PUBLIC_OTHER_FILES } from "@/lib/constants";
import { nextReceiptIndex, receiptFileName, saveAntragFile, deleteStoredFile } from "@/lib/attachments";
import { doneSinceForStatus } from "@/lib/done-archive";
import { isArchiveTriggerEnabled } from "@/lib/board-trigger-policy";
import { isPublicFinalStatus } from "@/lib/application-board-roles";
import { cardFileFields, logFileEvent, PUBLIC_ACTOR, sha256OfStoredFile } from "@/lib/file-audit";
import { itemCaption, replaceReceiptItemsTx, ReceiptItemError } from "@/lib/application-portal/receipt-items";

export type UploadPurpose = "general" | "resubmission" | "receipt";
export class PublicWorkflowError extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function publicGates(archive: boolean, receipt: boolean, statusId: number | null, board: { resubmitStatusId: number | null; receiptToStatusId: number | null }, validTarget: boolean) {
  // null === null wäre „Nachreichung“ für Karten ohne bestätigten Status (unbestätigte Sperrspalte).
  return { canUploadDocuments: !archive, canResubmit: !archive && board.resubmitStatusId != null && board.resubmitStatusId === statusId,
    canReceipt: !archive && receipt && board.receiptToStatusId != null && validTarget };
}

async function lockedWorkflow(tx: Tx, cardId: number) {
  // Row locks also serialize against ordinary internal card moves. Recheck
  // gates AFTER locking; advisory locks alone do not protect against moves.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x5055}, ${cardId})`);
  let board: typeof boards.$inferSelect | undefined;
  let card: typeof cards.$inferSelect | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    const [identity] = await tx.select({ boardId: cards.boardId }).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    if (!identity) throw new PublicWorkflowError("Antrag nicht gefunden.");
    [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, identity.boardId))).for("share");
    [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
    if (!card) throw new PublicWorkflowError("Antrag nicht gefunden.");
    if (board && card.boardId === board.id) break;
    board = undefined;
  }
  if (!board || !card || card.boardId !== board.id) throw new PublicWorkflowError("Antrag nicht gefunden.");
  const statuses = await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, board.id))).for("share");
  const status = statuses.find((s) => s.id === card.publicStatusId);
  if (!statuses.some(s => s.id === card.statusId) || board.inventoryBoardId != null) throw new PublicWorkflowError("Antrag nicht gefunden.");
  if (board.closedAt) throw new PublicWorkflowError("Das Haushaltsjahr dieses Antrags ist abgeschlossen. Es können keine Dateien mehr eingereicht werden.");
  if (card.withdrawnAt) throw new PublicWorkflowError("Dieser Antrag wurde zurückgezogen. Es können keine Dateien mehr eingereicht werden.");
  // Auch vom Done-Sweep weggeräumte Karten (archived_at) nehmen öffentlich nichts mehr an.
  const archived = isArchiveTriggerEnabled(board, status) || card.archivedAt != null;
  const validReceiptTarget = board.receiptToStatusId != null && statuses.some((s) => s.id === board.receiptToStatusId);
  const gates = publicGates(archived, !!status?.isReceiptTrigger, card.publicStatusId, board, validReceiptTarget);
  if (!gates.canUploadDocuments) throw new PublicWorkflowError("Dieser Antrag ist bereits archiviert. Es können keine Dateien mehr eingereicht werden.");
  if (card.lockedAt) { gates.canResubmit = false; gates.canReceipt = !archived; }
  if (board.attachmentFields!=null && !board.attachmentFields.includes("receipts")) gates.canReceipt=false;
  // Nur aus einer aktuell gewählten Quittungs-Quellspalte darf die Einreichung die Karte
  // weiterbewegen; gesperrte Karten nehmen Quittungen auch woanders an, bleiben dort aber stehen.
  // Interne Bewegung in eine noch unbestätigte Sperrspalte: Öffentlich bleibt der bisherige
  // Status maßgeblich, die Karte darf aber nicht aus der ausstehenden Sperre gezogen werden.
  const pendingLock = !card.lockedAt && card.statusId !== card.publicStatusId;
  // Abschlussspalten (Abgelehnt, Zurückgezogen, Verfallen, Zahlungen abgeschlossen): keine allgemeinen Nachträge mehr.
  const finalColumn = await isPublicFinalStatus(board, card.publicStatusId, tx);
  return { card, board, gates, validReceiptTarget, inReceiptSource: !!status?.isReceiptTrigger, pendingLock, finalColumn };
}

/**
 * Leichte Vorprüfung vor dem Schreiben bis zu 25 MiB großer Dateien auf Platte
 * (verhindert Disk-Churn bei bereits geschlossenen/gesperrten/vollen Karten).
 * Die verbindliche Prüfung bleibt `lockedWorkflow` in der schreibenden Transaktion.
 */
async function preflightPublicAttachment(cardId: number, purpose: UploadPurpose): Promise<void> {
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  if (!card) throw new PublicWorkflowError("Antrag nicht gefunden.");
  const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId))).limit(1);
  if (!board || board.inventoryBoardId != null) throw new PublicWorkflowError("Antrag nicht gefunden.");
  if (board.closedAt) throw new PublicWorkflowError("Das Haushaltsjahr dieses Antrags ist abgeschlossen. Es können keine Dateien mehr eingereicht werden.");
  if (card.withdrawnAt) throw new PublicWorkflowError("Dieser Antrag wurde zurückgezogen. Es können keine Dateien mehr eingereicht werden.");
  const statuses = await db.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, board.id)));
  const status = statuses.find((s) => s.id === card.publicStatusId);
  if (!statuses.some((s) => s.id === card.statusId)) throw new PublicWorkflowError("Antrag nicht gefunden.");
  const archived = isArchiveTriggerEnabled(board, status) || card.archivedAt != null;
  const validReceiptTarget = board.receiptToStatusId != null && statuses.some((s) => s.id === board.receiptToStatusId);
  const gates = publicGates(archived, !!status?.isReceiptTrigger, card.publicStatusId, board, validReceiptTarget);
  if (!gates.canUploadDocuments) throw new PublicWorkflowError("Dieser Antrag ist bereits archiviert. Es können keine Dateien mehr eingereicht werden.");
  if (card.lockedAt) { gates.canResubmit = false; gates.canReceipt = !archived; }
  if (board.attachmentFields != null && !board.attachmentFields.includes("receipts")) gates.canReceipt = false;
  if (card.lockedAt && purpose !== "receipt") throw new PublicWorkflowError("Dieser Antrag ist gesperrt. Nur Quittungen können ergänzt werden.");
  if (purpose !== "receipt" && await isPublicFinalStatus(board, card.publicStatusId)) throw new PublicWorkflowError("Dieser Antrag ist abgeschlossen. Es können keine Dateien mehr eingereicht werden.");
  if ((purpose === "receipt" && !gates.canReceipt) || (purpose === "resubmission" && !gates.canResubmit)) throw new PublicWorkflowError("Dieser Einreichungsbereich ist aktuell nicht freigeschaltet.");
  if (purpose !== "receipt") {
    const [field] = await db.select({ key: boardCardFields.fieldKey }).from(boardCardFields)
      .where(and(eq(boardCardFields.boardId, board.id), eq(boardCardFields.fieldKey, "other_pdfs"), eq(boardCardFields.visible, true))).limit(1);
    if (!field) throw new PublicWorkflowError("Für diesen Antrag können keine weiteren Dateien eingereicht werden.");
  }
  const existing = await db.select({ id: attachments.id }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, cardId), eq(attachments.kind, "other"))));
  if (existing.length >= MAX_PUBLIC_OTHER_FILES) throw new PublicWorkflowError("Maximale Anzahl an Dateien erreicht.");
}

async function visibleFieldTx(tx: Tx, boardId: number, fieldKey: string) {
  const [row] = await tx.select({ key: boardCardFields.fieldKey }).from(boardCardFields)
    .where(and(eq(boardCardFields.boardId, boardId), eq(boardCardFields.fieldKey, fieldKey), eq(boardCardFields.visible, true)));
  return !!row;
}

/** Antragsnummer nur, wenn das Feld am Board sichtbar ist (sonst verriete der
 * Quittungsname die ausgeblendete Nummer an interne Lesende und Antragstellende). */
async function visibleNumberTx(tx: Tx, boardId: number, number: string | null) {
  if (!number) return null;
  return await visibleFieldTx(tx, boardId, "number") ? number : null;
}

/** `itemIds`: Antragsgegenstände einer Quittung (Pflicht bei Portal-Anträgen, nur für Quittungen). */
export async function insertPublicAttachment(cardId: number, purpose: UploadPurpose, saved: { filename: string; relPath: string; mime: string; size: number; sha256?: string }, itemIds: number[] = []) {
  // Prüfsumme vor der Transaktion (normalerweise bereits beim Speichern berechnet).
  const sha256 = saved.sha256 ?? await sha256OfStoredFile(saved.relPath);
  return db.transaction(async (tx) => {
    const { card, gates, finalColumn } = await lockedWorkflow(tx, cardId);
    if (card.lockedAt && purpose !== "receipt") throw new PublicWorkflowError("Dieser Antrag ist gesperrt. Nur Quittungen können ergänzt werden.");
    if (finalColumn && purpose !== "receipt") throw new PublicWorkflowError("Dieser Antrag ist abgeschlossen. Es können keine Dateien mehr eingereicht werden.");
    if ((purpose === "receipt" && !gates.canReceipt) || (purpose === "resubmission" && !gates.canResubmit)) throw new PublicWorkflowError("Dieser Einreichungsbereich ist aktuell nicht freigeschaltet.");
    // Allgemeine Dateien und Nachreichungen landen im Bereich „Dateien (PDF)“; ist er am Board
    // ausgeblendet, nimmt der Status-Link keine solchen Dateien an (Quittungen: eigener Bereich).
    if (purpose !== "receipt" && !(await visibleFieldTx(tx, card.boardId, "other_pdfs"))) throw new PublicWorkflowError("Für diesen Antrag können keine weiteren Dateien eingereicht werden.");
    const existing = await tx.select({ filename: attachments.filename }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, cardId), eq(attachments.kind, "other"))));
    if (existing.length >= MAX_PUBLIC_OTHER_FILES) throw new PublicWorkflowError("Maximale Anzahl an Dateien erreicht.");
    const number = purpose === "receipt" ? await visibleNumberTx(tx, card.boardId, card.number) : null;
    const filename = purpose === "receipt" ? receiptFileName(number, nextReceiptIndex(number, existing.map((a) => a.filename)), saved.filename, saved.mime) : saved.filename;
    const [inserted] = await tx.insert(attachments).values({ cardId, kind: "other", uploadPurpose: purpose, filename, path: saved.relPath, mime: saved.mime, size: saved.size, uploadedBy: null }).returning();
    // Antragsgegenstände (Vorsortierung): nur bei Quittungen, Pflicht sobald der Antrag Positionen hat.
    let chosen: { position: number; label: string }[] = [];
    try { chosen = purpose === "receipt" ? await replaceReceiptItemsTx(tx, cardId, inserted.id, itemIds, true) : []; }
    catch (error) { throw error instanceof ReceiptItemError ? new PublicWorkflowError(error.message) : error; }
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, cardId));
    await logFileEvent(tx, { ...cardFileFields(inserted), action: "upload", actor: PUBLIC_ACTOR, boardId: card.boardId, sha256,
      details: { source: "public", purpose, ...(filename !== saved.filename ? { originalFilename: saved.filename } : {}) } });
    return chosen.length ? `${filename} (zu ${chosen.map(itemCaption).join(", ")})` : filename;
  });
}

/** File IO precedes the short transaction. Any failed DB association removes
 * exactly that new file; existing attachments are never touched. */
type SavedPublicFile = { filename: string; relPath: string; mime: string; size: number; sha256?: string };
export async function storePublicAttachment(cardId: number, purpose: UploadPurpose, file: File, itemIds: number[] = [], dependencies: {
  save: (cardId: number, file: File) => Promise<SavedPublicFile>;
  insert: (cardId: number, purpose: UploadPurpose, saved: SavedPublicFile, itemIds?: number[]) => Promise<string>;
  remove: (relPath: string) => Promise<void>;
  preflight?: (cardId: number, purpose: UploadPurpose) => Promise<void>;
} = {
  save: saveAntragFile, insert: insertPublicAttachment, remove: deleteStoredFile, preflight: preflightPublicAttachment,
}) {
  if (dependencies.preflight) await dependencies.preflight(cardId, purpose);
  const saved = await dependencies.save(cardId, file);
  try { return await dependencies.insert(cardId, purpose, saved, itemIds); }
  catch (error) { await dependencies.remove(saved.relPath); throw error; }
}

export async function submitPublicWorkflow(cardId: number, purpose: "receipt" | "resubmission") {
  return db.transaction(async (tx) => {
    const { card, board, gates, validReceiptTarget, inReceiptSource, pendingLock } = await lockedWorkflow(tx, cardId);
    if (purpose === "resubmission") {
      if (!gates.canResubmit) throw new PublicWorkflowError("Nachreichung ist aktuell nicht freigeschaltet.");
      await tx.update(cards).set({ resubmittedAt: new Date(), updatedAt: new Date() }).where(eq(cards.id, cardId));
      return { boardId: board.id, target: null };
    }
    // Gesperrte Karte außerhalb einer Quellspalte (z. B. „Abgelehnt“, „Verfallen“, „Zahlungen
    // abgeschlossen“) oder ohne gültige Zielspalte: Quittung bestätigen, aber keinen Spaltenwechsel auslösen.
    if (card.lockedAt && gates.canReceipt && (!validReceiptTarget || !inReceiptSource)) return {boardId:board.id,target:null};
    // Ausstehende Sperre: Quittung annehmen, die Karte bleibt in der Sperrspalte.
    if (pendingLock && gates.canReceipt) return { boardId: board.id, target: null };
    if (!gates.canReceipt || !validReceiptTarget || board.receiptToStatusId == null) throw new PublicWorkflowError("Quittungseinreichung ist aktuell nicht freigeschaltet.");
    const target = board.receiptToStatusId;
    const [row] = await tx.select({ m: max(cards.position) }).from(cards).where(trashAnd(activeRows.cards, and(eq(cards.boardId, board.id), eq(cards.statusId, target))));
    await tx.update(cards).set({ statusId: target, position: (row?.m ?? -1) + 1, ...(card.lockedAt ? {} : { resubmittedAt: null }), doneSince: doneSinceForStatus(effectiveDoneStatusId(board), target, card.doneSince), updatedAt: new Date() }).where(eq(cards.id, cardId));
    return { boardId: board.id, target };
  });
}
