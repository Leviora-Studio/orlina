// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Account-based finance overviews (Migration 0118): one account, one calendar
// year, no source boards. The application list shows every card, on any board,
// with planned amounts on the account for this year or payments in this year's
// cashbook of the account. Payments count by cashbook year; planned amounts by
// the card's plan year (linked meeting, otherwise creation year).
import { noForecastStatusIds } from "@/lib/application-board-roles";
import { asResourceViewer } from "@/lib/system-user";
import { activeRows } from "@/lib/trash-visibility";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, boards, cards, cardBudgetPlans, cardBudgetPositions, cashbookEntries, users, type FinanceBoard } from "@/lib/db/schema";
import { canAccessBoard } from "@/lib/authz";
import { visibleFieldKeysLoader } from "@/lib/board-fields";
import { maskHiddenFinanceCardFields } from "@/lib/card-field-projection";
import { cashbookPermission } from "@/lib/cashbook/access";
import { effectiveCashbookEntries } from "@/lib/cashbook/projection";
import { accountCashbooks, cardPlanYears } from "@/lib/finance-accounts";
import { isAccountYearArchived, isFiscalYearArchived } from "@/lib/archive-access";
import type { AntragRow } from "@/lib/finance-data";

export type AccountFinanceProjection = {
  accountName: string;
  cashbook: { id: number; name: string } | null;
  /** The finance owner cannot read this year's cashbook of the account. */
  cashbookUnreadable: boolean;
  live: Map<string, number>;
  actual: Map<string, number>;
  cardRows: AntragRow[];
  /** Effektive Buchungen je Karte und Haushaltstitel über alle lesbaren Kassenbücher des Kontos. */
  paidByCard: Map<number, Map<string, number>>;
};

type Row = { amount: number; budgetTitle: string; accountId?: number | null };
const add = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) ?? 0) + value);

export async function accountFinanceProjection(fb: FinanceBoard): Promise<AccountFinanceProjection> {
  const accountId = fb.accountId!, year = fb.year!;
  const [account] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId));
  // System-owned overviews (fiscal years) read all sources; others use the owner's own rights.
  const [ownerRow] = await db.select().from(users).where(eq(users.id, fb.ownerId));
  const owner = ownerRow ? asResourceViewer(ownerRow) : undefined;

  // Payments: every readable cashbook of the account; totals only from this year's book.
  const books = await accountCashbooks(accountId);
  // Archivgrenze: Eine offene Übersicht zeigt keine Kartenangaben archivierter Antragsboards, auch wenn
  // ihr Eigentümer (System, Admin) das Archiv lesen darf. Bezahlte Beträge früherer Jahre zählen weiter.
  const financeArchived = await isAccountYearArchived(accountId, year);
  const readable = [];
  for (const book of books) if (owner && ["manage", "read", "write"].includes(await cashbookPermission(owner, book) ?? "")) readable.push(book);
  const yearBook = books.find(book => book.year === year) ?? null;
  const readableYearBook = yearBook && readable.some(book => book.id === yearBook.id) ? yearBook : null;
  const entries = readable.length
    ? effectiveCashbookEntries(await db.select().from(cashbookEntries).where(and(activeRows.cashbookEntries, inArray(cashbookEntries.cashbookId, readable.map(book => book.id))))).filter(entry => entry.state === "posted")
    : [];
  const live = new Map<string, number>(), actual = new Map<string, number>();
  const paidAll = new Map<number, Map<string, number>>(), paidYear = new Map<number, Map<string, number>>();
  for (const entry of entries) {
    const inYear = entry.cashbookId === readableYearBook?.id;
    if (inYear) { add(actual, entry.data.budgetTitle, entry.data.amount); add(live, entry.data.budgetTitle, entry.data.amount); }
    if (entry.data.cardId == null) continue;
    for (const [target, include] of [[paidAll, true], [paidYear, inYear]] as const) {
      if (!include) continue;
      const titles = target.get(entry.data.cardId) ?? new Map<string, number>();
      add(titles, entry.data.budgetTitle, entry.data.amount);
      target.set(entry.data.cardId, titles);
    }
  }

  // Candidates: plans, budget positions or legacy single values on the account, plus booked cards.
  const containing = sql`${cardBudgetPlans.allocations} @> jsonb_build_array(jsonb_build_object('accountId', ${accountId}::integer))`;
  const planned = await db.select({ cardId: cardBudgetPlans.cardId }).from(cardBudgetPlans).where(and(activeRows.cardBudgetPlans, containing));
  const positioned = await db.select({ cardId: cardBudgetPositions.cardId }).from(cardBudgetPositions).where(and(activeRows.cardBudgetPositions, eq(cardBudgetPositions.accountId, accountId)));
  const single = await db.select({ cardId: cards.id }).from(cards).where(and(activeRows.cards, eq(cards.budgetMode, "single"), eq(cards.accountId, accountId)));
  const ids = [...new Set([...planned, ...positioned, ...single].map(row => row.cardId).concat([...paidYear.keys()]))];
  const cardList = ids.length ? await db.select().from(cards).where(and(activeRows.cards, inArray(cards.id, ids))) : [];
  const cardIds = cardList.map(card => card.id);
  const plans = cardIds.length ? await db.select().from(cardBudgetPlans).where(and(activeRows.cardBudgetPlans, inArray(cardBudgetPlans.cardId, cardIds))) : [];
  const positions = cardIds.length ? await db.select().from(cardBudgetPositions).where(and(activeRows.cardBudgetPositions, inArray(cardBudgetPositions.cardId, cardIds))) : [];
  const boardRows = cardList.length ? await db.select().from(boards).where(and(activeRows.boards, inArray(boards.id, [...new Set(cardList.map(card => card.boardId))]))) : [];
  const readableBoards = new Set<number>();
  for (const board of boardRows) if (owner && (financeArchived || !await isFiscalYearArchived(board.fiscalYearId)) && await canAccessBoard(owner, board)) readableBoards.add(board.id);
  const years = await cardPlanYears(cardIds);

  const cardRows: AntragRow[] = [];
  const fieldsOf = visibleFieldKeysLoader();
  for (const id of new Set([...cardIds, ...paidYear.keys()])) {
    const card = cardList.find(row => row.id === id), board = card ? boardRows.find(row => row.id === card.boardId) : undefined;
    if (card && (!board || board.inventoryBoardId != null)) continue;
    // Planned values only from boards the overview's owner may currently read (archive boundary,
    // deactivated or unauthorized owner): otherwise the card counts only with its bookings.
    const visible = !!card && readableBoards.has(card.boardId);
    const plan = plans.find(row => row.cardId === id);
    const budgetRows: Row[] = !card || !visible ? [] : plan ? plan.allocations
      : card.budgetMode === "positions" ? positions.filter(row => row.cardId === id).map(row => ({ amount: row.approvedAmount ?? 0, budgetTitle: row.budgetTitle ?? "", accountId: row.accountId }))
      : [{ amount: card.approvedAmount ?? 0, budgetTitle: card.budgetTitle ?? "", accountId: card.accountId }];
    const onAccount = budgetRows.filter(row => row.accountId === accountId && row.budgetTitle);
    const plannedInYear = !!card && onAccount.length > 0 && years.get(id) === year;
    const booked = paidYear.has(id);
    if (!plannedInYear && !booked) continue;
    const planned = new Map<string, number>();
    for (const row of onAccount) add(planned, row.budgetTitle, row.amount);
    // Amounts show right away; only cashbook selection requires a locked card (lib/cashbook/eligibility.ts).
    const paid = paidAll.get(id) ?? new Map<string, number>();
    // Open applications count at least their plan per title; overpayments and
    // payments of completed, expired or rejected applications stay as booked.
    if (plannedInYear && card && board && !noForecastStatusIds(board).includes(card.statusId)) {
      for (const [title, value] of planned) { const missing = value - (paid.get(title) ?? 0); if (missing > 0) add(live, title, missing); }
    }
    const titles = [...new Set([...planned.keys(), ...paid.keys()])];
    const breakdown = titles.map(title => ({ title, approved: planned.get(title) ?? 0, paid: paid.get(title) ?? 0, outstanding: Math.max(0, (planned.get(title) ?? 0) - (paid.get(title) ?? 0)) }));
    const sourceEntry = entries.find(entry => entry.data.cardId === id);
    // Disabled card fields stay hidden, also in finance views (the number too, unless the card is gone).
    // Unreadable cards show only the number archived with the booking.
    const fields = card ? await fieldsOf(card.boardId) : null;
    const number = fields && !fields.has("number") ? null : visible ? card!.number : sourceEntry?.data.number ?? String(id);
    cardRows.push(maskHiddenFinanceCardFields({
      id, number, title: visible ? card!.title : number ? `Antrag ${number}` : "Antrag", applicant: visible ? card!.applicant : "",
      budgetTitle: titles.join(", "), decisionRef: visible ? card!.decisionRef : null,
      instructionDate: visible ? card!.instructionDate : null, transferDate: visible ? card!.transferDate : null,
      accountId, approvedAmount: breakdown.reduce((sum, row) => sum + row.outstanding, 0),
      actualAmount: breakdown.reduce((sum, row) => sum + row.paid, 0), breakdown,
      ...(!visible && sourceEntry ? { href: `/intern/kassenbuch/vorgang/${sourceEntry.id}` } : {}),
    }, fields ?? new Set(["number"])));
  }
  return {
    accountName: account?.name ?? "—",
    cashbook: readableYearBook ? { id: readableYearBook.id, name: readableYearBook.name } : null,
    cashbookUnreadable: !!yearBook && !readableYearBook,
    live, actual, cardRows, paidByCard: paidAll,
  };
}
