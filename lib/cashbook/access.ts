// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { isSystemOwned } from "@/lib/system-user";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbooks, cashbookAccess, cashbookEntries, userGroups, users, type User } from "@/lib/db/schema";
import { getUserGroupIds } from "@/lib/authz";
import { isAccountYearArchived, isArchiveReader } from "@/lib/archive-access";
export type Cashbook = typeof cashbooks.$inferSelect;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/**
 * Acting person re-read inside the writing transaction (FOR SHARE): a deactivation or
 * role change during slow file, PDF or signature work cannot be overtaken by the
 * session user loaded at the start of the request. Pass the result to requireCashbook.
 */
export async function liveCashbookActor(tx: Tx, user: User): Promise<User> {
    const [live] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    if (!live?.isActive || live.isSystem || live.sessionVersion !== user.sessionVersion)
        throw new Error("Sie haben nicht die nötigen Rechte für dieses Kassenbuch.");
    return live;
}
/**
 * Locks an entry (FOR UPDATE, or FOR SHARE) only while it still belongs to the cashbook whose
 * rights were checked: moveCashbookEntries may have carried an undated entry into another
 * year's cashbook meanwhile. Throws instead of acting on the moved entry.
 */
export async function lockEntryInBook(tx: Tx, entryId: number, bookId: number, mode: "update" | "share" = "update") {
    const [entry] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, and(eq(cashbookEntries.id, entryId), eq(cashbookEntries.cashbookId, bookId)))).for(mode);
    if (!entry)
        throw new Error("Der Vorgang wurde zwischenzeitlich geändert. Bitte neu laden.");
    return entry;
}
type Reader = Pick<typeof db, "select">;
export async function cashbookPermission(user: User, book: Cashbook, reader: Reader = db): Promise<"manage" | "write" | "read" | "office" | null> {
    if (!user.isActive || book.deletedAt)
        return null;
    // Archivierte Haushaltsjahre: nur lesend über die Archiv-Freigabe; gesperrt = nur lesend.
    if (await isAccountYearArchived(book.accountId, book.year, reader))
        return await isArchiveReader(user, reader) ? "read" : null;
    const permission = await grantedCashbookPermission(user, book, reader);
    if (book.closedAt)
        return permission && permission !== "office" ? "read" : null;
    return permission;
}
async function grantedCashbookPermission(user: User, book: Cashbook, reader: Reader = db): Promise<"manage" | "write" | "read" | "office" | null> {
    // System-owned cashbooks (fiscal years) are managed by admins; the system owner itself reads its sources.
    if (book.ownerId === user.id || (user.role === "admin" && await isSystemOwned(book, reader)))
        return "manage";
    const groupIds = await getUserGroupIds(user.id, reader), grants = await reader.select().from(cashbookAccess).where(trashAnd(activeRows.cashbookAccess, eq(cashbookAccess.cashbookId, book.id)));
    const matching = grants.filter(g => g.userId === user.id || g.groupId != null && groupIds.includes(g.groupId));
    if (matching.some(g => g.accessLevel === "write"))
        return "write";
    if (matching.length)
        return "read";
    if (book.config.officeId === user.id)
        return "office";
    return null;
}
export async function requireCashbook(user: User, id: number, level: "read" | "write" | "manage" = "read", reader: Reader = db) {
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)
        throw new Error("Kassenbuch nicht verfügbar.");
    const [book] = await reader.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, id)));
    if (!book)
        throw new Error("Kassenbuch nicht verfügbar.");
    const permission = await cashbookPermission(user, book, reader);
    if (!permission || level !== "read" && book.closedAt || level === "manage" && permission !== "manage" || level === "write" && !["manage", "write"].includes(permission))
        throw new Error("Sie haben nicht die nötigen Rechte für dieses Kassenbuch.");
    return { book, permission };
}
export async function accessibleCashbooks(user: User) { const result = []; for (const book of await db.select().from(cashbooks).where(activeRows.cashbooks)) {
    if (await isAccountYearArchived(book.accountId, book.year))
        continue;
    const permission = await cashbookPermission(user, book);
    if (permission)
        result.push({ ...book, permission });
} return result; }
export async function cashbookWriters(book: Cashbook, reader: Reader = db) {
    const grants = await reader.select().from(cashbookAccess).where(trashAnd(activeRows.cashbookAccess, and(eq(cashbookAccess.cashbookId, book.id), eq(cashbookAccess.accessLevel, "write"))));
    const groupIds = grants.flatMap(g => g.groupId ? [g.groupId] : []);
    const memberships = groupIds.length ? await reader.select({ userId: userGroups.userId }).from(userGroups).where(trashAnd(activeRows.userGroups, inArray(userGroups.groupId, groupIds))) : [];
    const ids = [book.ownerId, ...grants.flatMap(g => g.userId ? [g.userId] : []), ...memberships.map(m => m.userId)];
    // System-owned cashbooks: admins manage them in place of an owner.
    const admins = await isSystemOwned(book, reader) ? (await reader.select({ id: users.id }).from(users).where(and(eq(users.role, "admin"), eq(users.isActive, true)))).map(u => u.id) : [];
    return reader.select().from(users).where(and(eq(users.isActive, true), eq(users.isSystem, false), inArray(users.id, [...ids, ...admins])));
}
export async function requireCashbookEntry(user: User, id: number, reader: Reader = db) { const [entry] = Number.isSafeInteger(id) && id > 0 && id <= 2147483647 ? await reader.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))) : []; if (!entry)
    throw new Error("Vorgang nicht verfügbar."); const access = await requireCashbook(user, entry.cashbookId, "read", reader); if (access.permission === "office" && entry.state !== "posted")
    throw new Error("Sie haben nicht die nötigen Rechte für diesen Vorgang."); return { ...access, entry }; }
