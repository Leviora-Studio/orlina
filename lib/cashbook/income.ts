// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Einnahmen im Kassenbuch (Migration 0138). Eine Einnahme ist bereits auf dem Konto
// eingegangen: Sie wird ohne Entwurf, Anweisung und Unterschriften direkt verbindlich
// mit ihrem Buchungstag gebucht. Wie jede Buchung ist sie danach unveränderlich und
// nur über eine Korrekturbuchung änderbar. Der Anfangsbestand (Übertrag aus dem
// Vorjahr) ist dagegen keine Buchung, sondern der Startwert des Kontostands.
import { and, desc, eq, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbooks, cashbookEntries, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { deleteStoredFile, displayFileName } from "@/lib/attachments";
import { validateCashbookBudgetTitle, getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { cashbookBalance, type CashbookFile } from "@/lib/cashbook-types";
import { requireCashbook, type Cashbook } from "./access";
import { syncCashbookDocuments } from "./documents";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { storeCashbookReceipt } from "./files";
import { activity } from "./service";
import { validDate, validateIncome } from "./validation";

export const MAX_INCOME_DOCUMENTS = 10;
/** Kontostände dürfen negativ sein; die Grenze entspricht dem DB-Check. */
export const MAX_OPENING_BALANCE_CENTS = 2_000_000_000_000;

/** `bytes` ist das lesbare PDF; bei E-Rechnungen kommen die Eckdaten und ggf. das XML-Original hinzu. */
export type IncomeUpload = { name: string; bytes: Buffer; invoice?: InvoiceSummary | null; original?: Buffer | null };

/** Books an income directly as a posted, dated entry. Returns the new entry id. */
export async function postCashbookIncome(user: User, bookId: number, raw: unknown, bookingDate: unknown, confirmation: unknown, uploads: IncomeUpload[] = []) {
    if (confirmation !== "BESTÄTIGEN") throw new Error("Bitte zur Bestätigung BESTÄTIGEN eingeben.");
    const { book } = await requireCashbook(user, bookId, "write");
    const data = validateIncome(raw);
    if (typeof bookingDate !== "string" || !validDate(bookingDate)) throw new Error("Bitte einen gültigen Buchungstag auswählen.");
    if (Number(bookingDate.slice(0, 4)) !== book.year) throw new Error(`Der Buchungstag muss im Kassenbuchjahr ${book.year} liegen.`);
    if (uploads.length > MAX_INCOME_DOCUMENTS) throw new Error(`Bitte höchstens ${MAX_INCOME_DOCUMENTS} Belege hochladen.`);
    await validateCashbookBudgetTitle(db, book, data.budgetTitle, undefined, "income");
    // The id is reserved first so the documents can be stored below the entry's own folder.
    const reserved = await db.execute(sql`SELECT nextval(pg_get_serial_sequence('cashbook_entries','id'))::integer AS id`);
    const entryId = Number(reserved.rows[0].id);
    const files: CashbookFile[] = [];
    try {
        for (const [index, upload] of uploads.entries()) files.push(...await storeCashbookReceipt(book.id, entryId, { pdf: upload.bytes, invoice: upload.invoice, original: upload.original }, displayFileName(`Einnahmebeleg${index + 1}_${upload.name}`)));
        await db.transaction(async (tx) => {
            const [current] = await tx.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, bookId))).for("update");
            await requireCashbook(user, bookId, "write");
            if (Number(bookingDate.slice(0, 4)) !== current.year) throw new Error(`Der Buchungstag muss im Kassenbuchjahr ${current.year} liegen.`);
            await validateCashbookBudgetTitle(tx, current, data.budgetTitle, undefined, "income");
            const role = current.config.speakerId === user.id ? "speaker" : "finance";
            await tx.insert(cashbookEntries).values({ id: entryId, cashbookId: bookId, creatorId: user.id, kind: "income", state: "posted", data, role, files, authorizedAt: new Date(), bookingDate });
            await activity(tx, user, bookId, entryId, "income", { data: { amount: data.amount, budgetTitle: data.budgetTitle, holder: data.holder, purpose: data.purpose, bookingDate }, files: files.map(file => ({ id: file.id, filename: file.filename, sha256: file.sha256, kind: file.kind })) });
        });
    } catch (error) {
        for (const file of files) await deleteStoredFile(file.path).catch(() => {});
        throw error;
    }
    await syncCashbookDocuments(entryId).catch(() => {});
    return entryId;
}

/** Closing balance of the same account's cashbook of the nearest earlier year, as a suggestion for the opening balance. */
export async function previousYearClosing(book: Cashbook) {
    if (book.accountId == null) return null;
    const [previous] = await db.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.accountId, book.accountId), lt(cashbooks.year, book.year))).orderBy(desc(cashbooks.year)).limit(1);
    if (!previous) return null;
    const entries = await db.select({ id: cashbookEntries.id, correctsId: cashbookEntries.correctsId, state: cashbookEntries.state, kind: cashbookEntries.kind, data: cashbookEntries.data }).from(cashbookEntries).where(and(activeRows.cashbookEntries, eq(cashbookEntries.cashbookId, previous.id)));
    return { id: previous.id, name: previous.name, year: previous.year, closed: !!previous.closedAt, balance: cashbookBalance(previous.openingBalance, entries).balance };
}

/**
 * Sets or clears the opening balance. It is no booking and creates no entry; the
 * optional income title only tells the finance overview where the carry-over counts.
 */
export async function saveCashbookOpeningBalance(user: User, bookId: number, revision: number, amount: number | null, title: string | null) {
    if (amount != null && (!Number.isSafeInteger(amount) || Math.abs(amount) > MAX_OPENING_BALANCE_CENTS)) throw new Error("Bitte einen gültigen Anfangsbestand eingeben.");
    const incomeTitle = amount == null ? null : typeof title === "string" && title.trim() ? title.trim() : null;
    if (incomeTitle != null && incomeTitle.length > 200) throw new Error("Ungültiger Einnahmetitel.");
    const { book } = await requireCashbook(user, bookId, "manage");
    if (incomeTitle != null && incomeTitle !== book.openingBalanceTitle && !(await getCashbookBudgetTitles(book, "income")).some(option => option.value === incomeTitle))
        throw new Error("Bitte einen Einnahmetitel aus dem aktuellen Haushaltsplan des Kassenbuchs wählen.");
    await db.transaction(async (tx) => {
        const [current] = await tx.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, bookId))).for("update");
        await requireCashbook(user, bookId, "manage");
        if (!current || current.revision !== revision) throw new Error("Einstellungen wurden zwischenzeitlich geändert.");
        await tx.update(cashbooks).set({ openingBalance: amount, openingBalanceTitle: incomeTitle, revision: revision + 1 }).where(eq(cashbooks.id, bookId));
        await activity(tx, user, bookId, null, "opening_balance", { before: { openingBalance: current.openingBalance, openingBalanceTitle: current.openingBalanceTitle }, after: { openingBalance: amount, openingBalanceTitle: incomeTitle } });
    });
}
