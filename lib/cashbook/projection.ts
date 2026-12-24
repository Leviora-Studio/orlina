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
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import type { Cashbook } from "./access";
/** Selectable applications: for year cashbooks the locked cards of the account's application list, otherwise the configured boards. */
export async function cashbookCandidates(user: User, book: Cashbook) {
    if (book.accountId != null) {
        const ids = [...await accountApplicationCardIds(book.accountId, book.year)];
        const result = [];
        for (const card of ids.length ? await db.select().from(cards).where(trashAnd(activeRows.cards, inArray(cards.id, ids))).orderBy(asc(cards.number), asc(cards.id)) : []) {
            const visible = await getVisibleFieldKeys(card.boardId);
            const receipts = (await db.select({ id: attachments.id, filename: attachments.filename, kind:attachments.kind, uploadPurpose:attachments.uploadPurpose, invoice:attachments.invoice }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind,"other"), eq(attachments.mime,"application/pdf"), eq(attachments.uploadPurpose, "receipt")))).orderBy(asc(attachments.id))).filter(file => isCardAttachmentVisible(file, visible));
            result.push({ id: card.id, label: [card.number, card.title].filter(Boolean).join(" · "), number: card.number ?? String(card.id), receipts, hasAnnexB: await hasAnnexBPayee(card.id) });
        }
        return result;
    }
    return legacyCashbookCandidates(user, book);
}
async function legacyCashbookCandidates(user: User, book: Cashbook) { const result = []; for (const boardId of book.config.sourceBoardIds) {
    const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId)));
    if (!board?.isApplicationBoard || !await canAccessBoard(user, board))
        continue;
    const visible = await getVisibleFieldKeys(board.id);
    for (const card of await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.boardId, boardId))).orderBy(asc(cards.id))) {
        if (!card.lockedAt)
            continue;
        const receipts = (await db.select({ id: attachments.id, filename: attachments.filename, kind:attachments.kind, uploadPurpose:attachments.uploadPurpose, invoice:attachments.invoice }).from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.kind,"other"), eq(attachments.mime,"application/pdf"), eq(attachments.uploadPurpose, "receipt")))).orderBy(asc(attachments.id))).filter(file=>isCardAttachmentVisible(file,visible)).map(file=>({id:file.id,filename:file.filename,invoice:file.invoice}));
        result.push({ id: card.id, label: [card.number, card.title].filter(Boolean).join(" · "), number: card.number ?? String(card.id), receipts, hasAnnexB: await hasAnnexBPayee(card.id) });
    }
} return result; }
/** Antragsportal: Hat die aktuelle Fassung Überweisungsdaten aus Anlage B? */
async function hasAnnexBPayee(cardId: number): Promise<boolean> {
    const version = await currentVersion(cardId);
    return !!version && versionPayload(version).payee != null;
}
/** Book access is intentionally not required for the board's read-only payment summary. */
export async function postedCardBookings(cardId: number) { return db.select({ id: cashbookEntries.id, bookingNumber:cashbookEntries.bookingNumber, cashbookId: cashbookEntries.cashbookId, data: cashbookEntries.data, authorizedAt: cashbookEntries.authorizedAt, bookingDate: cashbookEntries.bookingDate, correctsId: cashbookEntries.correctsId }).from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, and(eq(cashbookEntries.state, "posted"), sql `${cashbookEntries.data}->>'cardId' = ${String(cardId)}`))).then(rows => rows.filter(r => r.data.cardId === cardId)); }
export function effectiveCashbookEntries<T extends {
    id: number;
    correctsId: number | null;
}>(entries: T[]) { const superseded = new Set(entries.flatMap(e => e.correctsId ? [e.correctsId] : [])); return entries.filter(e => !superseded.has(e.id)); }
