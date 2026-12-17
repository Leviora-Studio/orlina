// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { currentVersion, versionPayload } from "@/lib/application-portal/versions";
import { accountApplicationCardIds } from "./eligibility";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boards, cards, cashbookEntries, type User } from "@/lib/db/schema";
import { canAccessBoard } from "@/lib/authz";
import { isSystemOwned } from "@/lib/system-user";
import { isFiscalYearArchived } from "@/lib/archive-access";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import type { Cashbook } from "./access";
/** Selectable applications: for year cashbooks the locked cards of the account's application list, otherwise the configured boards. */
export async function cashbookCandidates(user: User, book: Cashbook) {
    if (book.accountId != null) {
        const ids = [...await accountApplicationCardIds(book.accountId, book.year)];
        // Only system-owned (fiscal-year) cashbooks bypass the person's own board rights.
        const systemOwned = await isSystemOwned(book);
        const boardAccess = new Map<number, boolean>();
        const result = [];
        for (const card of ids.length ? await db.select().from(cards).where(trashAnd(activeRows.cards, inArray(cards.id, ids))).orderBy(asc(cards.number), asc(cards.id)) : []) {
            if (!systemOwned) {
                if (!boardAccess.has(card.boardId)) {
                    const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId)));
                    boardAccess.set(card.boardId, !!board && await canAccessBoard(user, board));
                }
                if (!boardAccess.get(card.boardId)) continue;
            }
            const visible = await getVisibleFieldKeys(card.boardId);
            const receipts = (await db.select({ id: attachments.id, filename: attachments.filename, kind:attachments.kind, uploadPurpose:attachments.uploadPurpose }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind,"other"), eq(attachments.mime,"application/pdf"), eq(attachments.uploadPurpose, "receipt")))).orderBy(asc(attachments.id))).filter(file => isCardAttachmentVisible(file, visible));
            result.push(candidate(card, visible, receipts, await hasAnnexBPayee(card.id, visible)));
        }
        return result;
    }
    return legacyCashbookCandidates(user, book);
}
async function legacyCashbookCandidates(user: User, book: Cashbook) { const result = []; for (const boardId of book.config.sourceBoardIds) {
    const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId)));
    if (!board?.isApplicationBoard || board.inventoryBoardId != null || await isFiscalYearArchived(board.fiscalYearId) || !await canAccessBoard(user, board))
        continue;
    const visible = await getVisibleFieldKeys(board.id);
    for (const card of await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.boardId, boardId))).orderBy(asc(cards.id))) {
        if (!card.lockedAt || card.withdrawnAt)
            continue;
        const receipts = (await db.select({ id: attachments.id, filename: attachments.filename, kind:attachments.kind, uploadPurpose:attachments.uploadPurpose }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind,"other"), eq(attachments.mime,"application/pdf"), eq(attachments.uploadPurpose, "receipt")))).orderBy(asc(attachments.id))).filter(file=>isCardAttachmentVisible(file,visible)).map(file=>({id:file.id,filename:file.filename}));
        result.push(candidate(card, visible, receipts, await hasAnnexBPayee(card.id, visible)));
    }
} return result; }
/** Hidden board fields stay hidden in the cashbook: the number only when visible (fallback: card ID, as for cards without a number). */
export function cashbookCardNumber(card: { id: number; number: string | null }, visible: Set<string>): string {
    return (visible.has("number") ? card.number : null) ?? String(card.id);
}
function candidate<R>(card: { id: number; number: string | null; title: string }, visible: Set<string>, receipts: R[], hasAnnexB: boolean) {
    return { id: card.id, label: [visible.has("number") ? card.number : null, card.title].filter(Boolean).join(" · "), number: cashbookCardNumber(card, visible), receipts, hasAnnexB };
}
/** Antragsportal: Hat die aktuelle Fassung Überweisungsdaten aus Anlage B (nur bei sichtbarem Feld Anlage B)? */
async function hasAnnexBPayee(cardId: number, visible: Set<string>): Promise<boolean> {
    if (!visible.has("annex_b")) return false;
    const version = await currentVersion(cardId);
    return !!version && versionPayload(version).payee != null;
}
/** Book access is intentionally not required for the board's read-only payment summary. */
export async function postedCardBookings(cardId: number) { return db.select({ id: cashbookEntries.id, bookingNumber:cashbookEntries.bookingNumber, cashbookId: cashbookEntries.cashbookId, data: cashbookEntries.data, authorizedAt: cashbookEntries.authorizedAt, bookingDate: cashbookEntries.bookingDate, correctsId: cashbookEntries.correctsId }).from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, and(eq(cashbookEntries.state, "posted"), sql `${cashbookEntries.data}->>'cardId' = ${String(cardId)}`))).then(rows => rows.filter(r => r.data.cardId === cardId)); }
export function effectiveCashbookEntries<T extends {
    id: number;
    correctsId: number | null;
}>(entries: T[]) { const superseded = new Set(entries.flatMap(e => e.correctsId ? [e.correctsId] : [])); return entries.filter(e => !superseded.has(e.id)); }
