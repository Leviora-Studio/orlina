// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { boards, boardStatuses } from "@/lib/db/schema";
import { requireBoardSettingsAccess } from "@/lib/authz";
import { applicationRoleIssues, loadRoleStatuses, receiptsActive } from "@/lib/application-board-roles";

/**
 * Sämtliche Spaltenrollen eines Antragsboards in einem Formular: Sperrspalten,
 * Abschlussspalten, Zurückgezogen, Quittungsquellen und -ziel, Nachreichung und
 * Änderungsspalten. Antragsboards haben keine separaten Trigger-Spalten mehr.
 * Pflichtrollen dürfen nie leer gespeichert werden.
 */
export async function saveLockColumnsAction(boardId: number, _previous: {
    error?: string;
    success?: string;
}, data: FormData) {
    const { board } = await requireBoardSettingsAccess(boardId);
    if (!board.isApplicationBoard || board.inventoryBoardId != null)
        return { error: "Diese Einstellung ist nur auf Antragsboards verfügbar." };
    const ids = [...new Set(data.getAll("statusId").map(Number))], amendments = [...new Set(data.getAll("amendmentStatusId").map(Number))];
    const completed = Number(data.get("completedStatusId")) || null, expired = Number(data.get("expiredStatusId")) || null, rejected = Number(data.get("rejectedStatusId")) || null, withdrawn = Number(data.get("withdrawnStatusId")) || null;
    const resubmit = Number(data.get("resubmitStatusId")) || null, receiptSources = [...new Set(data.getAll("receiptStatusId").map(Number))], receiptTo = Number(data.get("receiptToStatusId")) || null;
    const result = await db.transaction(async (tx): Promise<{ error?: string; success?: string }> => {
        const [fresh] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId))).for("update");
        if (!fresh) return { error: "Board nicht gefunden." };
        const statuses = await loadRoleStatuses(boardId, tx);
        // Ohne Quittungsbereich bleiben gespeicherte Quittungsrollen unverändert (das Formular zeigt sie dann nicht).
        const receipts = receiptsActive(fresh);
        const sources = receipts ? receiptSources : statuses.filter(status => status.isReceiptTrigger).map(status => status.id);
        const target = receipts ? receiptTo : fresh.receiptToStatusId;
        if ([...ids, ...amendments, ...(receipts ? receiptSources : []), ...[completed, expired, rejected, withdrawn, resubmit, receipts ? receiptTo : null].filter((id): id is number => id != null)].some(id => !statuses.some(s => s.id === id)))
            return { error: "Bitte nur Spalten dieses Boards auswählen." };
        const proposed = statuses.map(status => ({ ...status, isLockColumn: ids.includes(status.id), allowsAmendment: amendments.includes(status.id), isReceiptTrigger: sources.includes(status.id) }));
        const issues = applicationRoleIssues({ ...fresh, completedStatusId: completed, expiredStatusId: expired, rejectedStatusId: rejected, withdrawnStatusId: withdrawn, resubmitStatusId: resubmit, receiptToStatusId: target }, proposed);
        if (issues.length) return { error: issues.join(" ") };
        await tx.update(boardStatuses).set({ isLockColumn: false, allowsAmendment: false, isReceiptTrigger: false }).where(eq(boardStatuses.boardId, boardId));
        if (sources.length)
            await tx.update(boardStatuses).set({ isReceiptTrigger: true }).where(and(eq(boardStatuses.boardId, boardId), inArray(boardStatuses.id, sources)));
        if (ids.length)
            await tx.update(boardStatuses).set({ isLockColumn: true }).where(and(eq(boardStatuses.boardId, boardId), inArray(boardStatuses.id, ids)));
        if (amendments.length)
            await tx.update(boardStatuses).set({ allowsAmendment: true }).where(and(eq(boardStatuses.boardId, boardId), inArray(boardStatuses.id, amendments)));
        await tx.update(boards).set({ completedStatusId: completed, expiredStatusId: expired, rejectedStatusId: rejected, withdrawnStatusId: withdrawn, resubmitStatusId: resubmit, receiptToStatusId: target, receiptFromStatusId: null }).where(eq(boards.id, boardId));
        return { success: "Gespeichert." };
    });
    if (result.success) revalidatePath(`/intern/board/${boardId}`, "layout");
    return result;
}
