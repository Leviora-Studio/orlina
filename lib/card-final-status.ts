// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Cards with posted cashbook bookings must not move into the expired or rejected
// column (Migration 0119 enforces the same rule as a database trigger).
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookEntries, cashbooks } from "@/lib/db/schema";

type Reader = Pick<typeof db, "select" | "selectDistinct">;
export const BOOKED_FINAL_STATUS_ERROR = "Karten mit Buchungen im Kassenbuch können nicht nach „Verfallen“, „Abgelehnt“ oder „Zurückgezogen“ verschoben werden.";

/** Card ids (of the given list) with at least one posted booking in an active cashbook. */
export async function bookedCardIds(cardIds: number[], reader: Reader = db): Promise<Set<number>> {
  if (!cardIds.length) return new Set();
  const rows = await reader.selectDistinct({ cardId: sql<string>`${cashbookEntries.data}->>'cardId'` }).from(cashbookEntries)
    .innerJoin(cashbooks, eq(cashbooks.id, cashbookEntries.cashbookId))
    .where(and(eq(cashbookEntries.state, "posted"), isNull(cashbooks.deletedAt), inArray(sql`${cashbookEntries.data}->>'cardId'`, cardIds.map(String))));
  return new Set(rows.map(row => Number(row.cardId)));
}

/** Error text when the move is not allowed, otherwise null. */
export async function bookedFinalStatusError(cardId: number, board: { expiredStatusId: number | null; rejectedStatusId: number | null; withdrawnStatusId?: number | null }, statusId: number, reader: Reader = db): Promise<string | null> {
  if (statusId !== board.expiredStatusId && statusId !== board.rejectedStatusId && statusId !== board.withdrawnStatusId) return null;
  return (await bookedCardIds([cardId], reader)).has(cardId) ? BOOKED_FINAL_STATUS_ERROR : null;
}
