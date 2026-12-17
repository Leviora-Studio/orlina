// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { attachments, boards, cards, cardActivity } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { isDbId } from "@/lib/db-id";
import { canEditBoard, lockLiveBoardWriter } from "@/lib/authz";
import { deleteStoredFile, nextReceiptIndex, receiptFileName, saveAntragFile, validateUploadContent } from "@/lib/attachments";
import { lockApplicationCard, LockGateError } from "@/lib/card-lock";
import { PDF_MIME } from "@/lib/constants";
import { cardFileFields, logFileEvent, userActor } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";
export async function lockCardAction(cardId: number, expectedStatusId: number, acknowledgeUnsigned = false): Promise<{ error?: string; unsigned?: boolean }> {
    const user = await requireUser();
    try { await lockApplicationCard(user, cardId, expectedStatusId, { acknowledgeUnsigned, sessionVersion: user.sessionVersion }); }
    catch (error) {
        if (error instanceof LockGateError) return { error: error.message, unsigned: error.unsigned };
        throw error;
    }
    revalidatePath(`/intern/card/${cardId}`);
    revalidatePath("/intern/board", "layout");
    return {};
}
export async function uploadReceiptAction(cardId: number, _prev: {
    error?: string;
    success?: string;
}, data: FormData) {
    const user = await requireUser();
    if (!isDbId(cardId)) return { error: "Kein Schreibzugriff." };
    const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    const [board] = card ? await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId))) : [];
    if (!card || !board || !await canEditBoard(user, board))
        return { error: "Kein Schreibzugriff." };
    // Leih-Systemboards tragen nur Tracking-Karten; Dateien laufen über das Inventar.
    if (board.inventoryBoardId != null || (board.attachmentFields != null && !board.attachmentFields.includes("receipts"))) return {error:"Dieses Board hat keinen Quittungsbereich."};
    const file = data.get("file");
    if (!(file instanceof File))
        return { error: "Bitte eine Quittung auswählen." };
    const error = await validateUploadContent(file, PDF_MIME);
    if (error)
        return { error };
    const saved = await saveAntragFile(card.id, file);
    try {
        await db.transaction(async (tx) => {
            const [fresh] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, card.id))).for("update");
            if (!fresh || fresh.boardId !== board.id)
                throw new Error("Karte nicht verfügbar.");
            // Live unter der Kartensperre (Deaktivierung, Herabstufung, entzogene Freigabe, Jahresabschluss).
            if (!(await lockLiveBoardWriter(tx, user.id, fresh.boardId, board.id, user.sessionVersion)))
                throw new Error("Kein Schreibzugriff.");
            const existing = await tx.select({ filename: attachments.filename }).from(attachments).where(trashAnd(activeRows.attachments, eq(attachments.cardId, card.id)));
            const receiptNumber = visibleCardNumber(fresh.number, await getVisibleFieldKeys(board.id, tx));
            const filename = receiptFileName(receiptNumber, nextReceiptIndex(receiptNumber, existing.map(a => a.filename)), saved.filename, saved.mime);
            const [inserted] = await tx.insert(attachments).values({ cardId: card.id, kind: "other", uploadPurpose: "receipt", filename, path: saved.relPath, mime: saved.mime, size: saved.size, uploadedBy: user.id }).returning();
            await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "attachment_added", detail: `Quittung intern hinzugefügt: ${describeCardFile(inserted)}` });
            await logFileEvent(tx, { ...cardFileFields(inserted), action: "upload", actor: userActor(user.id), boardId: board.id, sha256: saved.sha256, details: { source: "web", originalFilename: saved.filename, lockedCard: fresh.lockedAt != null } });
            await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, card.id));
        });
    }
    catch {
        await deleteStoredFile(saved.relPath);
        return { error: "Die Quittung konnte nicht gespeichert werden." };
    }
    revalidatePath(`/intern/card/${cardId}`);
    return { success: "Quittung hinzugefügt." };
}
