// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Account-based finance model (Migrations 0118/0119): a finance overview and a cashbook
// each belong to exactly one account and calendar year. Planned amounts belong to the
// fiscal year of the card's application board; boards outside the year model fall back
// to the year of the linked meeting, otherwise the creation year.
import { activeRows } from "@/lib/trash-visibility";
import { and, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cards, cardMeetingLinks, cashbooks, financeBoards, fiscalYears, meetings } from "@/lib/db/schema";
import { berlinYearMonth } from "@/lib/dates";

type Reader = Pick<typeof db, "select">;

export function berlinYear(value: Date | string | number = new Date()): number {
  return Number(berlinYearMonth(value).slice(0, 4));
}

/** Plan year per card: fiscal year of its board, else linked active meeting (Europe/Berlin), else creation year. */
export async function cardPlanYears(cardIds: number[], reader: Reader = db): Promise<Map<number, number>> {
  if (!cardIds.length) return new Map();
  const rows = await reader
    .select({ id: cards.id, createdAt: cards.createdAt, startsAt: meetings.startsAt, fiscalYear: fiscalYears.year })
    .from(cards)
    .leftJoin(boards, eq(boards.id, cards.boardId))
    .leftJoin(fiscalYears, eq(fiscalYears.id, boards.fiscalYearId))
    .leftJoin(cardMeetingLinks, eq(cardMeetingLinks.cardId, cards.id))
    .leftJoin(meetings, and(eq(meetings.id, cardMeetingLinks.meetingId), activeRows.meetings))
    .where(inArray(cards.id, cardIds));
  return new Map(rows.map(row => [row.id, row.fiscalYear ?? berlinYear(row.startsAt ?? row.createdAt)]));
}

export async function cardPlanYear(cardId: number, reader: Reader = db): Promise<number> {
  return (await cardPlanYears([cardId], reader)).get(cardId) ?? berlinYear();
}

/** The finance overview of an account and year, if one exists. */
export async function accountFinanceBoardId(accountId: number, year: number, reader: Reader = db, lock = false): Promise<number | null> {
  const query = reader.select({ id: financeBoards.id }).from(financeBoards)
    .where(and(activeRows.financeBoards, eq(financeBoards.accountId, accountId), eq(financeBoards.year, year)));
  const [row] = await (lock ? query.for("share") : query);
  return row?.id ?? null;
}

/** Title catalog of an account for a plan year; falls back to the account's former catalog setting. */
export async function accountCatalogFinanceBoardId(account: { id: number; financeBoardId: number | null }, year: number, reader: Reader = db, lock = false): Promise<number | null> {
  return (await accountFinanceBoardId(account.id, year, reader, lock)) ?? account.financeBoardId;
}

/** Cashbooks with an account use that account's finance overview of the cashbook year. */
export async function cashbookCatalogFinanceBoardId(book: { accountId: number | null; year: number; financeBoardId: number | null }, reader: Reader = db, lock = false): Promise<number | null> {
  return book.accountId != null ? accountFinanceBoardId(book.accountId, book.year, reader, lock) : book.financeBoardId;
}

/** The cashbook of an account and year, if one exists. */
export async function accountYearCashbook(accountId: number, year: number, reader: Reader = db) {
  const [book] = await reader.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.accountId, accountId), eq(cashbooks.year, year)));
  return book ?? null;
}

/** All active cashbooks of an account (every year). */
export async function accountCashbooks(accountId: number, reader: Reader = db) {
  return reader.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.accountId, accountId)));
}

/** Whether another active finance overview already uses this account and year. */
export async function accountYearTaken(accountId: number, year: number, exceptId: number | null, reader: Reader = db): Promise<boolean> {
  const rows = await reader.select({ id: financeBoards.id }).from(financeBoards)
    .where(and(activeRows.financeBoards, eq(financeBoards.accountId, accountId), eq(financeBoards.year, year), ...(exceptId ? [ne(financeBoards.id, exceptId)] : [])));
  return rows.length > 0;
}

/** Whether another active cashbook already uses this account and year. */
export async function cashbookAccountYearTaken(accountId: number, year: number, exceptId: number | null, reader: Reader = db): Promise<boolean> {
  const rows = await reader.select({ id: cashbooks.id }).from(cashbooks)
    .where(and(activeRows.cashbooks, isNotNull(cashbooks.accountId), eq(cashbooks.accountId, accountId), eq(cashbooks.year, year), ...(exceptId ? [ne(cashbooks.id, exceptId)] : [])));
  return rows.length > 0;
}
