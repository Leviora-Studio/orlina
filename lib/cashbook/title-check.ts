// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Entries moved into the next year keep their budget title. If the title is missing
// from that year's household plan, the current state stays marked red until a
// correction booking switches it to an available title (Migration 0119).
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { effectiveCashbookEntries } from "./projection";
import type { Cashbook } from "./access";

export async function invalidTitleEntryIds(book: Cashbook, posted: { id: number; correctsId: number | null; data: { budgetTitle: string } }[]): Promise<number[]> {
  if (book.accountId == null) return [];
  const titles = new Set((await getCashbookBudgetTitles(book)).map((option) => option.value));
  if (!titles.size) return [];
  return effectiveCashbookEntries(posted).filter((entry) => !titles.has(entry.data.budgetTitle)).map((entry) => entry.id);
}
