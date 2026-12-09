// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Which applications a cashbook may book (CLAUDE.md "Kassenbuch und Antragsübersicht").
// Cashbooks of an account and year use exactly the application list of that account's
// finance overview: locked cards with planned amounts on the account in the cashbook year,
// on any application board. Everything belongs to the system, so the booking person's own
// board rights do not matter there (deliberate). Cashbooks without account keep the former
// rule: configured application boards plus the person's own board access.
import { activeRows } from "@/lib/trash-visibility";
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cardBudgetPlans, cardBudgetPositions, cards, type Board, type Card, type User } from "@/lib/db/schema";
import { canAccessBoard } from "@/lib/authz";
import { cardPlanYears } from "@/lib/finance-accounts";
import type { Cashbook } from "./access";

type Reader = Pick<typeof db, "select">;

/** Locked cards of the account's application list for a year (plan on the account in that plan year). */
export async function accountApplicationCardIds(accountId: number, year: number, reader: Reader = db, onlyCardIds?: number[]): Promise<Set<number>> {
  const scope = onlyCardIds ? inArray(cards.id, onlyCardIds.length ? onlyCardIds : [-1]) : undefined;
  const containing = sql`${cardBudgetPlans.allocations} @> jsonb_build_array(jsonb_build_object('accountId', ${accountId}::integer))`;
  const locked = and(activeRows.cards, isNotNull(cards.lockedAt), isNull(boards.inventoryBoardId), eq(boards.isApplicationBoard, true), scope);
  const planned = await reader.select({ id: cards.id }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).innerJoin(cardBudgetPlans, eq(cardBudgetPlans.cardId, cards.id)).where(and(locked, containing));
  const positioned = await reader.select({ id: cards.id }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId)).innerJoin(cardBudgetPositions, eq(cardBudgetPositions.cardId, cards.id))
    .where(and(locked, eq(cardBudgetPositions.accountId, accountId), sql`not exists (select 1 from card_budget_plans p where p.card_id = ${cards.id})`));
  const single = await reader.select({ id: cards.id }).from(cards).innerJoin(boards, eq(boards.id, cards.boardId))
    .where(and(locked, eq(cards.budgetMode, "single"), eq(cards.accountId, accountId), sql`not exists (select 1 from card_budget_plans p where p.card_id = ${cards.id})`));
  const ids = [...new Set([...planned, ...positioned, ...single].map((row) => row.id))];
  const years = await cardPlanYears(ids, reader);
  return new Set(ids.filter((id) => years.get(id) === year));
}

/** Whether the cashbook may book (and copy files of) this card for the given person. */
export async function cashbookCardAllowed(user: User, book: Cashbook, card: Card | undefined, board: Board | null | undefined, reader: Reader = db): Promise<boolean> {
  if (!card?.lockedAt || !board?.isApplicationBoard || board.inventoryBoardId != null) return false;
  if (book.accountId != null) return (await accountApplicationCardIds(book.accountId, book.year, reader, [card.id])).has(card.id);
  return book.config.sourceBoardIds.includes(board.id) && await canAccessBoard(user, board);
}
