// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { cashbookCardAllowed } from "./eligibility";
import { currentCashbookYear, validCashbookYear } from "./calendar-year";
import { syncCashbookDocuments } from "./documents";
import { maybeArchiveCashbookEntry } from "./archive";
import { replaceInstructionFiles, removeReplacedInstructions } from "./instruction-files";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {snapshotCashbookSources,mergeSourceSnapshots,verifyCashbookFiles} from "./source-files";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { accounts, attachments, boards, cards, cashbooks, cashbookAccess, cashbookEntries, cashbookActivity, financeBoards, fiscalYears, fiscalYearAccounts, users, groups, type User } from "@/lib/db/schema";
import { isSystemOwned } from "@/lib/system-user";
import { isAccountYearArchived, isFiscalYearArchived } from "@/lib/archive-access";
import { cashbookAccountYearTaken } from "@/lib/finance-accounts";
import { validateCashbookBudgetTitle } from "@/lib/budget-title-catalog";
import { canAccessFinanceBoard, getFinanceBoardById } from "@/lib/finance";
import { canAccessBoard, getBoardById, isLiveAdmin } from "@/lib/authz";
import { buildCardNumber } from "@/lib/numbering";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { cashbookCardNumber } from "./projection";
import { defaultCashbookConfig, type CashbookConfig, type CashbookPayment, type CashbookRole } from "@/lib/cashbook-types";
import { cashbookPermission, cashbookWriters, liveCashbookActor, lockEntryInBook, requireCashbook, requireCashbookEntry } from "./access";
import { cashbookConfigSchema, validDate, validPurpose, validatePayment } from "./validation";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function activity(tx: Tx, user: User, bookId: number, entryId: number | null, type: string, detail: Record<string, unknown>) { await tx.insert(cashbookActivity).values({ cashbookId: bookId, entryId, userId: user.id, type, detail }); }
export async function createCashbook(user: User, name: string, year = currentCashbookYear(), accountId: number | null = null) { name = sanitizeSingleLine(name); if (user.role !== "admin" || !user.isActive)
    throw new Error("Nur Administrationskonten dürfen Kassenbücher erstellen."); if (!name.trim() || name.length > 120)
    throw new Error("Bitte einen Namen mit höchstens 120 Zeichen eingeben."); if(!validCashbookYear(year))throw new Error("Bitte ein gültiges Kassenbuchjahr zwischen 1900 und 9998 eingeben."); return db.transaction(async (tx) => { if (!await isLiveAdmin(tx, user.id, user.sessionVersion)) throw new Error("Nur Administrationskonten dürfen Kassenbücher erstellen."); if (accountId != null) await assertCashbookAccount(tx, accountId, year, null); const [book] = await tx.insert(cashbooks).values({ name: name.trim(), year, ownerId: user.id, config: defaultCashbookConfig, accountId }).returning(); await activity(tx, user, book.id, null, "created", { name: book.name, year:book.year, accountId }); return book.id; }); }
/** Re-checks the acting person's live account state and manage permission on the locked cashbook row. */
async function liveCashbookManager(tx: Tx, user: User, book: typeof cashbooks.$inferSelect): Promise<User> {
    const [live] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    if (!live?.isActive || live.isSystem || live.sessionVersion !== user.sessionVersion || await cashbookPermission(live, book, tx) !== "manage")
        throw new Error("Sie haben nicht die nötigen Rechte für dieses Kassenbuch.");
    return live;
}
/** Cashbook of an account of a fiscal year (see isYearBound in lib/fiscal-years.ts; inlined to avoid an import cycle). */
async function yearBoundCashbook(tx: Tx, book: typeof cashbooks.$inferSelect): Promise<boolean> {
    if (book.accountId == null) return false;
    const rows = await tx.select({ id: fiscalYears.id }).from(fiscalYears).innerJoin(fiscalYearAccounts, eq(fiscalYearAccounts.fiscalYearId, fiscalYears.id)).where(and(eq(fiscalYears.year, book.year), eq(fiscalYearAccounts.accountId, book.accountId))).limit(1);
    return rows.length > 0;
}
/** One cashbook per account and calendar year (Migration 0118). */
async function assertCashbookAccount(tx: Tx, accountId: number, year: number, exceptId: number | null) {
    if (!Number.isSafeInteger(accountId) || accountId < 1 || accountId > 2147483647) throw new Error("Ungültiges Konto.");
    const [account] = await tx.select({ id: accounts.id }).from(accounts).where(trashAnd(activeRows.accounts, eq(accounts.id, accountId))).for("share");
    if (!account) throw new Error("Das Konto ist nicht verfügbar.");
    if (await cashbookAccountYearTaken(accountId, year, exceptId, tx)) throw new Error(`Für dieses Konto gibt es bereits ein Kassenbuch für ${year}.`);
}
export async function saveCashbookConfig(user: User, id: number, revision: number, config: CashbookConfig, financeBoardId?: number | null, year?:number, accountId?: number | null) { config = cashbookConfigSchema.parse(config); const { book } = await requireCashbook(user, id, "manage"); if (config.officeId && !(await db.select({ id: users.id }).from(users).where(and(eq(users.id, config.officeId), eq(users.isActive, true)))).length)
    throw new Error("Bitte eine aktive Person als Bürokraft auswählen."); const writers = await cashbookWriters(book); if ([config.speakerId, config.financeId].some(id => id != null && !writers.some(u => u.id === id)))
    throw new Error("Rollen erfordern aktuellen Schreibzugriff."); if (config.speakerId && config.speakerId === config.financeId)
    throw new Error("Die beiden Rollen müssen unterschiedliche Personen sein."); if (!validPurpose(config.purposeTemplate))
    throw new Error("Ungültige Verwendungszweck-Vorlage."); if (config.sourceBoardIds.length > 100)
    throw new Error("Zu viele Antragsboards."); for (const boardId of config.sourceBoardIds) {
    const source = await getBoardById(boardId);
    if (!source?.isApplicationBoard || !await canAccessBoard(user, source))
        throw new Error("Bitte nur zugängliche Antragsboards auswählen.");
    // Neu ausgewählte Boards archivierter Haushaltsjahre: Archivinhalt, nie buchbar.
    if (!book.config.sourceBoardIds.includes(boardId) && await isFiscalYearArchived(source.fiscalYearId))
        throw new Error("Antragsboards archivierter Haushaltsjahre können nicht ausgewählt werden.");
}
if (financeBoardId !== undefined && financeBoardId !== null && financeBoardId !== book.financeBoardId) {
 if(!Number.isSafeInteger(financeBoardId)||financeBoardId<1||financeBoardId>2147483647)throw new Error("Ungültiges Finanzboard.");
 const source=await getFinanceBoardById(financeBoardId);
 if(!source||!await canAccessFinanceBoard(user,source))throw new Error("Bitte ein zugängliches Finanzboard auswählen.");
 if(await isAccountYearArchived(source.accountId, source.year))throw new Error("Finanzboards archivierter Haushaltsjahre können nicht ausgewählt werden.");
}
await db.transaction(async (tx) => {
    const [current] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, id))).for("update");
    if (!current) throw new Error("Kassenbuch nicht verfügbar.");
    const live = await liveCashbookManager(tx, user, current);
    if (current.revision !== revision) throw new Error("Einstellungen wurden zwischenzeitlich geändert.");
    // Rollen- und Quellenziele unter FOR SHARE in der Transaktion erneut prüfen (kein TOCTOU).
    const roleUserIds = [...new Set([config.officeId, config.speakerId, config.financeId].filter((uid): uid is number => uid != null))].sort((a, b) => a - b);
    if (roleUserIds.length) {
        const activeRoleUsers = await tx.select({ id: users.id }).from(users).where(and(inArray(users.id, roleUserIds), eq(users.isActive, true), eq(users.isSystem, false))).for("share");
        const activeSet = new Set(activeRoleUsers.map((u) => u.id));
        if (config.officeId != null && !activeSet.has(config.officeId)) throw new Error("Bitte eine aktive Person als Bürokraft auswählen.");
        const liveWriters = await cashbookWriters(current, tx);
        if ([config.speakerId, config.financeId].some((uid) => uid != null && (!activeSet.has(uid) || !liveWriters.some((u) => u.id === uid)))) {
            throw new Error("Rollen erfordern aktuellen Schreibzugriff.");
        }
    }
    const sortedSourceBoardIds = [...new Set(config.sourceBoardIds)].sort((a, b) => a - b);
    if (sortedSourceBoardIds.length) {
        const lockedSources = await tx.select().from(boards).where(trashAnd(activeRows.boards, inArray(boards.id, sortedSourceBoardIds))).for("share");
        const sourceMap = new Map(lockedSources.map((b) => [b.id, b]));
        for (const boardId of sortedSourceBoardIds) {
            const source = sourceMap.get(boardId);
            if (!source?.isApplicationBoard || !await canAccessBoard(live, source, "read", tx)) {
                throw new Error("Bitte nur zugängliche Antragsboards auswählen.");
            }
            if (!current.config.sourceBoardIds.includes(boardId) && await isFiscalYearArchived(source.fiscalYearId, tx)) {
                throw new Error("Antragsboards archivierter Haushaltsjahre können nicht ausgewählt werden.");
            }
        }
    }
    const calendarYear=year??current.year;if(!validCashbookYear(calendarYear))throw new Error("Bitte ein gültiges Kassenbuchjahr zwischen 1900 und 9998 eingeben.");
    const nextAccount=accountId===undefined?current.accountId:accountId;
    // Fiscal-year cashbooks keep their account and year; only removing the account from the year deletes them.
    if((nextAccount!==current.accountId||calendarYear!==current.year)&&(await isSystemOwned(current,tx)||await yearBoundCashbook(tx,current)))throw new Error("Konto und Jahr eines Kassenbuchs eines Haushaltsjahres sind unveränderlich.");
    // Binding an account (or moving a bound book to another year) opens the account's application list; admins only.
    if(nextAccount!=null&&(nextAccount!==current.accountId||calendarYear!==current.year)&&live.role!=="admin")throw new Error("Nur Administrationskonten dürfen einem Kassenbuch ein Konto zuordnen.");
    if(calendarYear!==current.year){const [posted]=await tx.select({id:cashbookEntries.id}).from(cashbookEntries).where(and(eq(cashbookEntries.cashbookId,id),eq(cashbookEntries.state,"posted"))).limit(1);if(posted)throw new Error("Das Kassenbuchjahr ist nach der ersten verbindlichen Buchung unveränderlich.");}
    if(nextAccount!==current.accountId||(nextAccount!=null&&calendarYear!==current.year)){const [posted]=await tx.select({id:cashbookEntries.id}).from(cashbookEntries).where(and(eq(cashbookEntries.cashbookId,id),eq(cashbookEntries.state,"posted"))).limit(1);if(posted&&nextAccount!==current.accountId)throw new Error("Das Konto eines Kassenbuchs ist nach der ersten verbindlichen Buchung unveränderlich.");if(nextAccount!=null)await assertCashbookAccount(tx,nextAccount,calendarYear,id);}
    if (financeBoardId !== undefined && financeBoardId !== null && financeBoardId !== current.financeBoardId) {
        const [source] = await tx.select().from(financeBoards).where(trashAnd(activeRows.financeBoards, eq(financeBoards.id, financeBoardId))).for("share");
        if (!source || !await canAccessFinanceBoard(live, source, "read", tx)) throw new Error("Bitte ein zugängliches Finanzboard auswählen.");
        if (await isAccountYearArchived(source.accountId, source.year, tx)) throw new Error("Finanzboards archivierter Haushaltsjahre können nicht ausgewählt werden.");
    }
    if(config.bookingNumbering.year?.trim())config={...config,bookingNumbering:{...config.bookingNumbering,year:String(calendarYear)}};
    if(config.numbering.year.trim())config={...config,numbering:{...config.numbering,year:String(calendarYear)}};
    await tx.update(cashbooks).set({ config, year:calendarYear, accountId:nextAccount, revision: revision + 1, ...(financeBoardId !== undefined ? {financeBoardId} : {}) }).where(eq(cashbooks.id, id)); await activity(tx, user, id, null, "settings", { before: {...current.config,year:current.year,financeBoardId:current.financeBoardId,accountId:current.accountId}, after: {...config,year:calendarYear,financeBoardId:financeBoardId===undefined?current.financeBoardId:financeBoardId,accountId:nextAccount} }); }); }
export async function saveCashbookGrant(user: User, id: number, kind: "user" | "group", subjectId: number, access: "read" | "write" | "remove") {
    await requireCashbook(user, id, "manage");
    if (!Number.isSafeInteger(subjectId) || subjectId < 1 || subjectId > 2147483647) throw new Error("Die Person oder Gruppe ist nicht verfügbar.");
    await db.transaction(async (tx) => {
        const [current] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, id))).for("update");
        if (!current) throw new Error("Kassenbuch nicht verfügbar.");
        await liveCashbookManager(tx, user, current);
        const [subject] = kind === "user"
            ? await tx.select({ name: users.username }).from(users).where(access === "remove" ? and(eq(users.id, subjectId), eq(users.isSystem, false)) : and(eq(users.id, subjectId), eq(users.isSystem, false), eq(users.isActive, true))).for("share")
            : await tx.select({ name: groups.name }).from(groups).where(trashAnd(activeRows.groups, eq(groups.id, subjectId))).for("share");
        if (!subject) throw new Error("Die Person oder Gruppe ist nicht verfügbar.");
        const field = kind === "user" ? cashbookAccess.userId : cashbookAccess.groupId;
        const where = and(eq(cashbookAccess.cashbookId, id), eq(field, subjectId));
        const before = await tx.select().from(cashbookAccess).where(trashAnd(activeRows.cashbookAccess, where));
        await tx.delete(cashbookAccess).where(where);
        if (access !== "remove") await tx.insert(cashbookAccess).values({ cashbookId: id, ...(kind === "user" ? { userId: subjectId } : { groupId: subjectId }), accessLevel: access });
        await activity(tx, user, id, null, "sharing", { kind, subjectId, subjectName: subject.name, before, after: access });
    });
}
async function validateSource(user: User, book: typeof cashbooks.$inferSelect, data: CashbookPayment, reader: Pick<typeof db, "select"> = db) {
    if (data.business) {
        if (data.cardId != null || data.receiptIds.length)
            throw new Error("Geschäftsbedarf kann keinem Antrag zugeordnet werden.");
        return;
    }
    const [card] = data.cardId == null ? [] : await reader.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, data.cardId)));
    const board = card ? await getBoardById(card.boardId, reader) : null;
    if (!card || !await cashbookCardAllowed(user, book, card, board, reader))
        throw new Error(book.accountId != null ? "Bitte einen gesperrten Antrag aus der Antragsübersicht dieses Kontos und Jahres auswählen." : "Bitte einen gesperrten Antrag eines zugeordneten Antragsboards auswählen.");
    const receipts = await reader.select().from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.cardId, card.id), eq(attachments.uploadPurpose, "receipt"))));
    if (!data.receiptIds.length || data.receiptIds.some(id => !receipts.some(r => r.id === id)))
        throw new Error("Bitte vorhandene Quittungen dieses Antrags auswählen.");
}
export async function saveCashbookDraft(user: User, bookId: number, entryId: number | null, revision: number, raw: unknown, chosenRole: CashbookRole) {
    const { book } = await requireCashbook(user, bookId, "write");
    const data = validatePayment(raw);
    await validateSource(user, book, data);
    const [previous] = entryId == null ? [] : await db.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id,entryId)));
    if(entryId != null && (!previous || previous.cashbookId!==bookId || previous.creatorId!==user.id || previous.state!=="draft" || previous.revision!==revision))throw new Error("Der Entwurf ist nicht mehr bearbeitbar oder wurde geändert.");
    await validateCashbookBudgetTitle(db, book, data.budgetTitle, previous?.data.budgetTitle);
    const snapshots=await snapshotCashbookSources(user,book,data);
    const savedId = await db.transaction(async (tx) => {
        const [currentBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, bookId))).for("update");
        const live = await liveCashbookActor(tx, user);
        await requireCashbook(live, bookId, "write", tx);
        await validateSource(live, currentBook, data, tx);
        const role = currentBook.config.speakerId === user.id ? "speaker" : currentBook.config.financeId === user.id ? "finance" : chosenRole;
        if (!["speaker", "finance"].includes(role))
            throw new Error("Bitte die eigene Rolle auswählen.");
        if (entryId != null) {
            const [entry] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, and(eq(cashbookEntries.id, entryId), eq(cashbookEntries.cashbookId, bookId)))).for("update");
            if (!entry || entry.creatorId !== user.id || entry.state !== "draft" || entry.revision !== revision)
                throw new Error("Der Entwurf ist nicht mehr bearbeitbar oder wurde geändert.");
            await validateCashbookBudgetTitle(tx, currentBook, data.budgetTitle, entry.data.budgetTitle);
            if (data.business !== entry.data.business || data.cardId !== entry.data.cardId) {
                if (data.business) {
                    data.number = buildCardNumber(currentBook.config.numbering, currentBook.nextNumber);
                    await tx.update(cashbooks).set({ nextNumber: currentBook.nextNumber + 1 }).where(eq(cashbooks.id, bookId));
                }
                else {
                    const [source] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, data.cardId!)));
                    data.number = cashbookCardNumber(source, await getVisibleFieldKeys(source.boardId, tx));
                }
            }
            else
                data.number = entry.data.number;
            await tx.update(cashbookEntries).set({ data, revision: revision + 1, firstSignedAt: null, secondSignedAt: null, files: mergeSourceSnapshots(replaceInstructionFiles(entry.files),snapshots,data.business&&entry.data.business), role }).where(eq(cashbookEntries.id, entryId));
            await activity(tx, user, bookId, entryId, "edited", { before: entry.data, after: data });
            return entryId;
        }
        await validateCashbookBudgetTitle(tx, currentBook, data.budgetTitle);
        if (data.business) {
            data.number = buildCardNumber(currentBook.config.numbering, currentBook.nextNumber);
            await tx.update(cashbooks).set({ nextNumber: currentBook.nextNumber + 1 }).where(eq(cashbooks.id, bookId));
        }
        else {
            const [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, data.cardId!)));
            data.number = cashbookCardNumber(card, await getVisibleFieldKeys(card.boardId, tx));
        }
        const [entry] = await tx.insert(cashbookEntries).values({ cashbookId: bookId, creatorId: user.id, data, role, files:snapshots }).returning();
        await activity(tx, user, bookId, entry.id, "created", { data, role, files:snapshots.map(f=>({id:f.id,filename:f.filename,sha256:f.sha256,kind:f.kind})) });
        return entry.id;
    });
    if (previous) await removeReplacedInstructions(previous.files);
    await syncCashbookDocuments(savedId).catch(()=>{});
    return savedId;
}
const transitionOptionsSchema = z.object({
    secondSignerId: z.number().int().positive().max(2147483647).optional(),
    comment: z.string().max(4000).optional(),
    date: z.string().max(10).optional(),
    done: z.boolean().optional(),
}).strict();
export async function transitionCashbook(user: User, id: number, revision: number, action: "submit" | "return" | "authorize" | "office" | "bookingDate" | "resolveFlag", options: {
    secondSignerId?: number;
    comment?: string;
    date?: string;
    done?: boolean;
}) {
    // Strikt geprüft: Die Begründung landet im unveränderlichen Verlauf (nur bei Rückgabe, höchstens 4.000 Zeichen).
    const parsedOptions = transitionOptionsSchema.safeParse(options ?? {});
    if (!parsedOptions.success) throw new Error("Ungültige Eingabe.");
    const comment = action === "return" && parsedOptions.data.comment != null ? sanitizeMultiLine(parsedOptions.data.comment).trim() : "";
    options = { ...parsedOptions.data, comment: comment || undefined };
    const { book, permission, entry:sourceEntry } = await requireCashbookEntry(user, id);
    if(action==="submit"||action==="authorize")await verifyCashbookFiles(sourceEntry.files);
    await db.transaction(async (tx) => {
        await tx.select({ id: cashbooks.id }).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, book.id))).for(action === "authorize" ? "update" : "share");
        const liveAccess = await requireCashbook(await liveCashbookActor(tx, user), book.id, "read", tx);
        if (liveAccess.permission !== permission || liveAccess.book.revision !== book.revision)
            throw new Error("Die Kassenbuchrechte wurden geändert. Bitte neu laden.");
        if (liveAccess.book.closedAt)
            throw new Error("Dieses Kassenbuch ist gesperrt.");
        const writers = await cashbookWriters(liveAccess.book, tx);
        const entry = await lockEntryInBook(tx, id, book.id);
        if (entry.revision !== revision)
            throw new Error("Der Vorgang wurde zwischenzeitlich geändert. Bitte neu laden.");
        const writable = ["manage", "write"].includes(permission);
        let update: Partial<typeof cashbookEntries.$inferInsert> = { revision: revision + 1 };
        if (action === "submit") {
            if (!writable || entry.creatorId !== user.id || entry.state !== "draft" || !entry.firstSignedAt)
                throw new Error("Bitte zuerst das aktuelle Formular unterschreiben.");
            const configured = entry.role === "speaker" ? book.config.financeId : book.config.speakerId;
            const second = options.secondSignerId ?? (configured && writers.some(u => u.id === configured) ? configured : undefined);
            if (!second || second === user.id || !writers.some(u => u.id === second))
                throw new Error("Bitte eine andere schreibberechtigte Person für die zweite Unterschrift auswählen.");
            update = { ...update, state: "submitted", secondSignerId: second };
        }
        else if (action === "return") {
            if (!writable || entry.state !== "submitted" || entry.secondSignerId !== user.id || !options.comment?.trim())
                throw new Error("Zurückgeben erfordert die zugewiesene zweite Person und eine Begründung.");
            update = { ...update, state: "draft", firstSignedAt: null, secondSignedAt: null, files: replaceInstructionFiles(entry.files) };
        }
        else if (action === "authorize") {
            if (!writable || entry.state !== "submitted" || entry.secondSignerId !== user.id || !entry.firstSignedAt || !entry.secondSignedAt)
                throw new Error("Nur die zugewiesene zweite Person kann nach beiden Unterschriften die Anweisung erteilen.");
            update = { ...update, state: "posted", authorizedAt: new Date() };
        }
        else if (action === "office") {
            if (entry.state !== "posted" || entry.correctsId != null || book.config.officeId !== user.id || typeof options.done !== "boolean")
                throw new Error("Nur die zugewiesene Bürokraft kann Anweisungen abhaken.");
            update = { ...update, officeDone: options.done };
        }
        else if (action === "resolveFlag") {
            if ((!writable && liveAccess.book.config.officeId !== user.id) || entry.state !== "posted" || entry.correctsId != null || !entry.flaggedAt || entry.flagResolvedAt)
                throw new Error("Nur Schreibberechtigte und die zugewiesene Bürokraft können eine offene Rücksprache als geklärt markieren.");
            update = { ...update, flagResolvedAt: new Date(), flagResolvedBy: user.id };
        }
        else {
            if (!writable || entry.state !== "posted" || entry.bookingDate || !options.date || !validDate(options.date))
                throw new Error("Der Buchungstag kann nur einmal für einen gebuchten Vorgang festgelegt werden.");
            if(Number(options.date.slice(0,4))!==liveAccess.book.year)throw new Error(`Der Buchungstag muss im Kassenbuchjahr ${liveAccess.book.year} liegen.`);
            update = { ...update, bookingDate: options.date };
        }
        await tx.update(cashbookEntries).set(update).where(eq(cashbookEntries.id, id));
        await activity(tx, user, book.id, id, action, { before: { state: entry.state, bookingDate: entry.bookingDate, officeDone: entry.officeDone, secondSignerId: entry.secondSignerId }, after: update, comment: options.comment ?? null });
    });
    if(action==="return")await removeReplacedInstructions(sourceEntry.files);
    if(action==="bookingDate"||action==="authorize")await syncCashbookDocuments(id).catch(()=>{});
    if(action==="bookingDate")await maybeArchiveCashbookEntry(id).catch(error=>console.error(`[cashbook-archive] Entry #${id} remains queued`,error instanceof Error?error.name:"Error"));
}
export async function correctCashbookEntry(user: User, id: number, revision: number, raw: unknown, reason: string, confirmation: string) { const { entry, book } = await requireCashbookEntry(user, id); await requireCashbook(user, book.id, "write"); if (!reason.trim() || reason.length > 4000 || confirmation !== "BESTÄTIGEN")
    throw new Error("Bitte die Korrektur begründen und BESTÄTIGEN eingeben."); const data = validatePayment(raw); if (!["amount", "budgetTitle", "holder", "iban", "bank", "purpose"].some(key => data[key as keyof CashbookPayment] !== entry.data[key as keyof CashbookPayment]))
    throw new Error("Bitte mindestens einen Buchungswert ändern."); data.place = entry.data.place; data.date = entry.data.date; data.number = entry.data.number; data.cardId = entry.data.cardId; data.business = entry.data.business; data.receiptIds = entry.data.receiptIds; return db.transaction(async (tx) => { const [currentBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, book.id))).for("update"); await requireCashbook(await liveCashbookActor(tx, user), book.id, "write", tx); await validateCashbookBudgetTitle(tx, currentBook, data.budgetTitle, entry.data.budgetTitle); const fresh = await lockEntryInBook(tx, id, book.id); if (fresh.state !== "posted" || fresh.revision !== revision)
    throw new Error("Die Originalbuchung wurde geändert."); const [existing] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.correctsId, id))); if (existing)
    throw new Error("Bitte die jüngste Korrekturbuchung auswählen."); const [created] = await tx.insert(cashbookEntries).values({ cashbookId: book.id, creatorId: user.id, state: "posted", data, role: fresh.role, files: fresh.files, authorizedAt: new Date(), correctsId: id, correctionReason: reason.trim() }).returning(); await activity(tx, user, book.id, created.id, "correction", { originalId: id, before: fresh.data, after: data, reason }); return created.id; }); }

/** An emergency warning is organizational metadata; it never rewrites accounting values. */
export async function markCashbookInstructionIncorrect(user: User, id: number, revision: number, confirmation: string, reason = "") {
    if (confirmation !== "MARKIEREN") throw new Error("Bitte zur Bestätigung MARKIEREN eingeben.");
    if (typeof reason !== "string" || reason.length > 4000) throw new Error("Der Hinweis darf höchstens 4000 Zeichen enthalten.");
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("Bitte den Vorgang neu laden.");
    const note = sanitizeMultiLine(reason).trim() || null;
    const { book } = await requireCashbookEntry(user, id);
    await requireCashbook(user, book.id, "write");
    await db.transaction(async tx => {
        await tx.select({id:cashbooks.id}).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id,book.id))).for("share");
        await requireCashbook(await liveCashbookActor(tx, user),book.id,"write",tx);
        const entry = await lockEntryInBook(tx, id, book.id);
        if (entry.revision !== revision) throw new Error("Der Vorgang wurde inzwischen geändert. Bitte neu laden.");
        if (entry.state !== "posted" || entry.correctsId != null || entry.officeDone || entry.flaggedAt) throw new Error("Nur noch offene, nicht markierte Originalanweisungen können als falsch markiert werden.");
        const flaggedAt = new Date();
        await tx.update(cashbookEntries).set({ flaggedAt, flaggedBy:user.id, flagReason:note, revision:revision+1 }).where(eq(cashbookEntries.id,id));
        await activity(tx,user,book.id,id,"emergency_flag",{after:{flaggedAt:flaggedAt.toISOString(),flaggedBy:user.id},comment:note});
    });
}
