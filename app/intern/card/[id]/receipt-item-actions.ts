// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { attachments, boards, cardActivity, cards } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { requireUser } from "@/lib/auth";
import { canEditBoard, lockLiveBoardWriter } from "@/lib/authz";
import { isDbId } from "@/lib/db-id";
import { itemCaption, parseItemIds, replaceReceiptItemsTx, ReceiptItemError } from "@/lib/application-portal/receipt-items";

/**
 * Antragsgegenstände einer Quittung intern ändern (Vorsortierung der Antragstellenden).
 * Board-Schreibrecht genügt, auch auf gesperrten Karten: Datei und Karteninhalt bleiben unverändert.
 */
export async function setReceiptItemsAction(cardId: number, attachmentId: number, input: unknown): Promise<{ error?: string; ok?: true }> {
  const user = await requireUser();
  let itemIds: number[];
  try { itemIds = parseItemIds(input); } catch (error) { return { error: error instanceof ReceiptItemError ? error.message : "Ungültige Auswahl." }; }
  if (!isDbId(cardId) || !isDbId(attachmentId)) return { error: "Ungültige Quittung." };
  const [card] = await db.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  const [board] = card ? await db.select().from(boards).where(and(activeRows.boards, eq(boards.id, card.boardId))) : [];
  if (!card || !board || board.inventoryBoardId != null || !await canEditBoard(user, board)) return { error: "Kein Schreibzugriff." };
  if (board.closedAt) return { error: "Das Haushaltsjahr dieses Antrags ist abgeschlossen." };
  if (board.attachmentFields != null && !board.attachmentFields.includes("receipts")) return { error: "Dieses Board hat keinen Quittungsbereich." };
  try {
    await db.transaction(async (tx) => {
      const [fresh] = await tx.select({ id: cards.id, boardId: cards.boardId }).from(cards).where(and(activeRows.cards, eq(cards.id, cardId))).for("update");
      if (!fresh) throw new ReceiptItemError("Karte nicht verfügbar.");
      // Live unter der Kartensperre: Übertrag auf ein anderes Board, entzogene Rechte oder Jahresabschluss.
      if (!(await lockLiveBoardWriter(tx, user.id, fresh.boardId, board.id, user.sessionVersion))) throw new ReceiptItemError("Kein Schreibzugriff.");
      const [file] = await tx.select().from(attachments).where(and(activeRows.attachments, eq(attachments.id, attachmentId), eq(attachments.cardId, cardId), eq(attachments.uploadPurpose, "receipt")));
      if (!file) throw new ReceiptItemError("Quittung nicht gefunden.");
      const chosen = await replaceReceiptItemsTx(tx, cardId, attachmentId, itemIds, false);
      await tx.insert(cardActivity).values({ cardId, userId: user.id, type: "receipt_items", detail: `Quittung ${file.filename}: ${chosen.length ? chosen.map(itemCaption).join(", ") : "keinem Antragsgegenstand zugeordnet"}` });
    });
  } catch (error) {
    return { error: error instanceof ReceiptItemError ? error.message : "Die Zuordnung konnte nicht gespeichert werden." };
  }
  revalidatePath(`/intern/card/${cardId}`);
  return { ok: true };
}
