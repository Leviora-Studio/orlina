// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Lesezugriffe zur Einplanung je Antragsposition (siehe item-plan.ts).
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, cardBudgetPlans } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { getFinanceBudgetTitles } from "@/lib/budget-title-catalog";
import { accountCatalogFinanceBoardId, cardPlanYear } from "@/lib/finance-accounts";

type Reader = Pick<typeof db, "select">;

export type ItemPlanTitle = { code: string; label: string };

/**
 * Eingeplante Haushaltstitel je Position mit Bezeichnung aus dem Haushaltsplan des
 * Kontos (Jahr der Einplanung). Ohne Katalogtreffer bleibt die Titelnummer.
 * Keine Konten, Beträge oder internen Angaben: auch für die öffentliche Sicht geeignet.
 */
export async function itemPlanTitles(cardId: number, reader: Reader = db): Promise<Map<number, ItemPlanTitle>> {
  const [plan] = await reader.select({ allocations: cardBudgetPlans.allocations }).from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cardId)));
  const rows = (plan?.allocations ?? []).filter(row => row.itemId != null);
  if (!rows.length) return new Map();
  const year = await cardPlanYear(cardId, reader);
  const accountIds = [...new Set(rows.flatMap(row => row.accountId ? [row.accountId] : []))];
  const accountRows = accountIds.length ? await reader.select({ id: accounts.id, financeBoardId: accounts.financeBoardId }).from(accounts).where(inArray(accounts.id, accountIds)) : [];
  const catalogs = new Map<number, { value: string; label: string }[]>();
  for (const account of accountRows) catalogs.set(account.id, await getFinanceBudgetTitles(await accountCatalogFinanceBoardId(account, year, reader), reader));
  return new Map(rows.map(row => [row.itemId!, { code: row.budgetTitle, label: catalogs.get(row.accountId ?? 0)?.find(option => option.value === row.budgetTitle)?.label ?? row.budgetTitle }]));
}

/** Titelnummern je Position für den Bescheid-Fingerabdruck. */
export async function itemPlanTitleCodes(cardId: number, reader: Reader = db): Promise<Map<number, string>> {
  const [plan] = await reader.select({ allocations: cardBudgetPlans.allocations }).from(cardBudgetPlans).where(eq(cardBudgetPlans.cardId, cardId));
  return new Map((plan?.allocations ?? []).flatMap(row => row.itemId != null ? [[row.itemId, row.budgetTitle] as const] : []));
}
