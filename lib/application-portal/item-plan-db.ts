// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Lesezugriffe zur Einplanung je Antragsposition (siehe item-plan.ts).
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, cardBudgetPlans, financePlanItems } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { getFinanceBudgetTitles, type BudgetTitleOption } from "@/lib/budget-title-catalog";
import { accountCatalogFinanceBoardId, cardPlanYear } from "@/lib/finance-accounts";
import { davonLabel } from "@/lib/finance-plan";

type Reader = Pick<typeof db, "select">;

export type ItemPlanTitle = { code: string; label: string };

/** Eindeutiger Schlüssel einer eingeplanten Zeile inkl. optionaler davon-Position. */
export function planTitleKey(row: { budgetTitle: string; davonId?: number | null }): string {
  return row.davonId != null ? `${row.budgetTitle}#${row.davonId}` : row.budgetTitle;
}

/**
 * Lädt die Anzeigenamen aller referenzierten davon-Positionen (`davon …`) aus
 * dem Haushaltsplan (auch für Lesende und historische Einträge ohne vollen Katalog).
 */
export async function resolveDavonLabels(davonIds: readonly (number | null | undefined)[], reader: Reader = db): Promise<Record<number, string>> {
  const unique = [...new Set(davonIds.filter((id): id is number => id != null))];
  if (!unique.length) return {};
  const rows = await reader.select({ id: financePlanItems.id, title: financePlanItems.title }).from(financePlanItems).where(trashAnd(activeRows.financePlanItems, inArray(financePlanItems.id, unique)));
  return Object.fromEntries(rows.map((row) => [row.id, davonLabel(row.title)]));
}

/**
 * Eingeplante Haushaltstitel je Position mit Bezeichnung aus dem Haushaltsplan des
 * Kontos (Jahr der Einplanung), ggf. ergänzt um die gewählte davon-Position.
 * Ohne Katalogtreffer bleibt die Titelnummer.
 * Keine Konten, Beträge oder internen Angaben: auch für die öffentliche Sicht geeignet.
 */
export async function itemPlanTitles(cardId: number, reader: Reader = db): Promise<Map<number, ItemPlanTitle>> {
  const [plan] = await reader.select({ allocations: cardBudgetPlans.allocations }).from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cardId)));
  const rows = (plan?.allocations ?? []).filter(row => row.itemId != null);
  if (!rows.length) return new Map();
  const year = await cardPlanYear(cardId, reader);
  const accountIds = [...new Set(rows.flatMap(row => row.accountId ? [row.accountId] : []))];
  const accountRows = accountIds.length ? await reader.select({ id: accounts.id, financeBoardId: accounts.financeBoardId }).from(accounts).where(trashAnd(activeRows.accounts, inArray(accounts.id, accountIds))) : [];
  const catalogs = new Map<number, BudgetTitleOption[]>();
  for (const account of accountRows) catalogs.set(account.id, await getFinanceBudgetTitles(await accountCatalogFinanceBoardId(account, year, reader), reader));
  const fallbackDavon = await resolveDavonLabels(rows.map(row => row.davonId), reader);
  return new Map(rows.map(row => {
    const option = catalogs.get(row.accountId ?? 0)?.find(entry => entry.value === row.budgetTitle);
    const base = option?.label ?? row.budgetTitle;
    const davon = row.davonId != null ? (option?.davon?.find(d => d.id === row.davonId)?.label ?? fallbackDavon[row.davonId]) : undefined;
    return [row.itemId!, { code: planTitleKey(row), label: davon ? `${base} (${davon})` : base }];
  }));
}

/** Titelnummern (inkl. davon-Bezug) je Position für den Bescheid-Fingerabdruck. */
export async function itemPlanTitleCodes(cardId: number, reader: Reader = db): Promise<Map<number, string>> {
  const [plan] = await reader.select({ allocations: cardBudgetPlans.allocations }).from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cardId)));
  return new Map((plan?.allocations ?? []).flatMap(row => row.itemId != null ? [[row.itemId, planTitleKey(row)] as const] : []));
}
