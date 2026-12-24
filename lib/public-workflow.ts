import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { and, eq, max, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boards, boardStatuses, cards } from "@/lib/db/schema";
import { MAX_PUBLIC_OTHER_FILES } from "@/lib/constants";
import { nextReceiptIndex, receiptFileName, deleteStoredFile, type StoredFile } from "@/lib/attachments";
import { invoiceColumns, saveCardReceipt } from "@/lib/e-invoice/upload";
import { originalFileDetails } from "@/lib/e-invoice/audit";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { doneSinceForStatus } from "@/lib/done-archive";
import { isArchiveTriggerEnabled } from "@/lib/board-trigger-policy";
import { cardFileFields, logFileEvent, PUBLIC_ACTOR, sha256OfStoredFile } from "@/lib/file-audit";
import { itemCaption, replaceReceiptItemsTx, ReceiptItemError } from "@/lib/application-portal/receipt-items";

export type UploadPurpose = "general" | "resubmission" | "receipt";
export class PublicWorkflowError extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function publicGates(archive: boolean, receipt: boolean, statusId: number, board: { resubmitStatusId: number | null; receiptToStatusId: number | null }, validTarget: boolean) {
  return { canUploadDocuments: !archive, canResubmit: !archive && board.resubmitStatusId === statusId,
    canReceipt: !archive && receipt && board.receiptToStatusId != null && validTarget };
}

async function lockedWorkflow(tx: Tx, cardId: number) {
  // Row locks also serialize against ordinary internal card moves. Recheck
  // gates AFTER locking; advisory locks alone do not protect against moves.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x5055}, ${cardId})`);
  const [identity] = await tx.select({ boardId: cards.boardId }).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
  if (!identity) throw new PublicWorkflowError("Antrag nicht gefunden.");
  const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, identity.boardId))).for("share");
  const [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
  if (!card) throw new PublicWorkflowError("Antrag nicht gefunden.");
  const statuses = await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, card.boardId))).for("share");
  const status = statuses.find((s) => s.id === card.publicStatusId);
  if (!board || !statuses.some(s => s.id === card.statusId) || board.inventoryBoardId != null) throw new PublicWorkflowError("Antrag nicht gefunden.");
  if (board.closedAt) throw new PublicWorkflowError("Das Haushaltsjahr dieses Antrags ist abgeschlossen. Es können keine Dateien mehr eingereicht werden.");
  if (card.withdrawnAt) throw new PublicWorkflowError("Dieser Antrag wurde zurückgezogen. Es können keine Dateien mehr eingereicht werden.");
  const archived = isArchiveTriggerEnabled(board, status);
  const gates = publicGates(archived, !!status?.isReceiptTrigger, card.publicStatusId ?? 0, board, statuses.some((s) => s.id === board.receiptToStatusId));
  if (!gates.canUploadDocuments) throw new PublicWorkflowError("Dieser Antrag ist bereits archiviert. Es können keine Dateien mehr eingereicht werden.");
  if (card.lockedAt) { gates.canResubmit = false; gates.canReceipt = !archived; }
  if (board.attachmentFields!=null && !board.attachmentFields.includes("receipts")) gates.canReceipt=false;
  // Nur aus einer aktuell gewählten Quittungs-Quellspalte darf die Einreichung die Karte
  // weiterbewegen; gesperrte Karten nehmen Quittungen auch woanders an, bleiben dort aber stehen.
  return { card, board, gates, inReceiptSource: !!status?.isReceiptTrigger };
}

async function uploadContext(tx: Tx, cardId: number, purpose: UploadPurpose) {
  const { card, gates } = await lockedWorkflow(tx, cardId);
  if (card.lockedAt && purpose !== "receipt") throw new PublicWorkflowError("Dieser Antrag ist gesperrt. Nur Quittungen können ergänzt werden.");
  if ((purpose === "receipt" && !gates.canReceipt) || (purpose === "resubmission" && !gates.canResubmit)) throw new PublicWorkflowError("Dieser Einreichungsbereich ist aktuell nicht freigeschaltet.");
  const existing = await tx.select({ filename: attachments.filename, invoiceKey: attachments.invoiceKey }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, cardId), eq(attachments.kind, "other"))));
  if (existing.length >= MAX_PUBLIC_OTHER_FILES) throw new PublicWorkflowError("Maximale Anzahl an Dateien erreicht.");
  return { card, existing };
}
/** Vorabprüfung, damit nur zulässige Uploads gespeichert und aufbereitet werden; maßgeblich bleibt die Prüfung beim Zuordnen. */
export async function assertPublicUploadAllowed(cardId: number, purpose: UploadPurpose): Promise<void> {
  await db.transaction(async (tx) => { await uploadContext(tx, cardId, purpose); });
}

/** `itemIds`: Kostenpositionen einer Quittung (Pflicht bei Portal-Anträgen, nur für Quittungen). */
export async function insertPublicAttachment(cardId: number, purpose: UploadPurpose, saved: SavedPublicFile, itemIds: number[] = []) {
  // Prüfsumme vor der Transaktion (normalerweise bereits beim Speichern berechnet).
  const sha256 = saved.sha256 ?? await sha256OfStoredFile(saved.relPath);
  return db.transaction(async (tx) => {
    const { card, existing } = await uploadContext(tx, cardId, purpose);
    const filename = purpose === "receipt" ? receiptFileName(card.number, nextReceiptIndex(card.number, existing.map((a) => a.filename)), saved.filename) : saved.filename;
    const [inserted] = await tx.insert(attachments).values({ cardId, kind: "other", uploadPurpose: purpose, filename, path: saved.relPath, mime: saved.mime, size: saved.size, uploadedBy: null, ...invoiceColumns(saved) }).returning();
    // Kostenpositionen (Vorsortierung): nur bei Quittungen, Pflicht sobald der Antrag Positionen hat.
    let chosen: { position: number; label: string }[] = [];
    try { chosen = purpose === "receipt" ? await replaceReceiptItemsTx(tx, cardId, inserted.id, itemIds, true) : []; }
    catch (error) { throw error instanceof ReceiptItemError ? new PublicWorkflowError(error.message) : error; }
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, cardId));
    await logFileEvent(tx, { ...cardFileFields(inserted), action: "upload", actor: PUBLIC_ACTOR, boardId: card.boardId, sha256,
      details: { source: "public", purpose, ...(filename !== saved.filename ? { originalFilename: saved.filename } : {}), ...originalFileDetails(saved.original) } });
    // Nur dieselbe Karte: Andere Anträge dürfen über den Status-Link nicht erkennbar werden.
    const same = inserted.invoiceKey ? existing.filter((file) => file.invoiceKey === inserted.invoiceKey).map((file) => file.filename) : [];
    return `${filename}${chosen.length ? ` (zu ${chosen.map(itemCaption).join(", ")})` : ""}${same.length ? `. Hinweis: Dieselbe Rechnung liegt an diesem Antrag bereits vor (${same.join(", ")}).` : ""}`;
  });
}

/** File IO precedes the short transaction. Any failed DB association removes
 * exactly the new file(s); existing attachments are never touched. */
type SavedPublicFile = { filename: string; relPath: string; mime: string; size: number; sha256?: string; invoice?: InvoiceSummary | null; original?: StoredFile | null };
export async function storePublicAttachment(cardId: number, purpose: UploadPurpose, file: File, itemIds: number[] = [], dependencies: {
  save: (cardId: number, file: File) => Promise<SavedPublicFile>;
  insert: (cardId: number, purpose: UploadPurpose, saved: SavedPublicFile, itemIds?: number[]) => Promise<string>;
  remove: (relPath: string) => Promise<void>;
} = {
  save: saveCardReceipt, insert: insertPublicAttachment, remove: deleteStoredFile,
}) {
  const saved = await dependencies.save(cardId, file);
  try { return await dependencies.insert(cardId, purpose, saved, itemIds); }
  catch (error) { await dependencies.remove(saved.relPath); if (saved.original) await dependencies.remove(saved.original.relPath); throw error; }
}

export async function submitPublicWorkflow(cardId: number, purpose: "receipt" | "resubmission") {
  return db.transaction(async (tx) => {
    const { card, board, gates, inReceiptSource } = await lockedWorkflow(tx, cardId);
    if (purpose === "resubmission") {
      if (!gates.canResubmit) throw new PublicWorkflowError("Nachreichung ist aktuell nicht freigeschaltet.");
      await tx.update(cards).set({ resubmittedAt: new Date(), updatedAt: new Date() }).where(eq(cards.id, cardId));
      return { boardId: board.id, target: null };
    }
    // Gesperrte Karte außerhalb einer Quellspalte (z. B. „Abgelehnt“, „Verfallen“, „Zahlungen
    // abgeschlossen“) oder ohne Zielspalte: Quittung bestätigen, aber keinen Spaltenwechsel auslösen.
    if (card.lockedAt && gates.canReceipt && (board.receiptToStatusId == null || !inReceiptSource)) return {boardId:board.id,target:null};
    if (!gates.canReceipt || board.receiptToStatusId == null) throw new PublicWorkflowError("Quittungseinreichung ist aktuell nicht freigeschaltet.");
    const target = board.receiptToStatusId;
    const [row] = await tx.select({ m: max(cards.position) }).from(cards).where(trashAnd(activeRows.cards, and(eq(cards.boardId, board.id), eq(cards.statusId, target))));
    await tx.update(cards).set({ statusId: target, position: (row?.m ?? -1) + 1, ...(card.lockedAt ? {} : { resubmittedAt: null }), doneSince: doneSinceForStatus(effectiveDoneStatusId(board), target, card.doneSince), updatedAt: new Date() }).where(eq(cards.id, cardId));
    return { boardId: board.id, target };
  });
}
