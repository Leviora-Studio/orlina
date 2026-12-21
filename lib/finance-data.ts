// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  accounts,
  cards,
  cardBudgetPositions,
  financeBoardAccounts,
  financeBoardExpenseAccounts,
  financePlanItems,
  type FinanceBoard,
} from "@/lib/db/schema";
import { resolveSourceBoards } from "@/lib/finance";
import { cashbookFinanceProjection } from "@/lib/cashbook/finance";
import { accountFinanceProjection, type IncomeProjection } from "@/lib/finance-account-data";
import { budgetTitles } from "@/lib/card-budget";
import { buildRows, effectivePlannedAmount, type ExpenseView } from "@/lib/finance-plan";
export { buildRows, type ExpenseLeaf, type ExpenseRow, type ExpenseView } from "@/lib/finance-plan";

export type PlanItem = typeof financePlanItems.$inferSelect;

export type AntragRow = {
  href?: string;
  breakdown?: {title:string;approved:number;paid:number;outstanding:number}[];
  id: number;
  number: string | null;
  budgetTitle: string | null;
  title: string;
  applicant: string;
  decisionRef: string | null;
  instructionDate: string | null;
  transferDate: string | null;
  approvedAmount: number | null;
  actualAmount: number | null;
  accountId: number | null;
};

export type FinanceData = {
  /** Set for account-based finance overviews (one account and year, Migration 0118). */
  accountModel?: { accountName: string; year: number; cashbook: { id: number; name: string } | null; cashbookUnreadable: boolean };
  accountNames: string[];
  // Effektiv für die Ausgaben-Berechnung (Live & Tatsächlich) genutzte Konten.
  expenseAccountNames: string[];
  // true = eigener (abweichender) Konten-Override für die Ausgaben-Views aktiv.
  expenseAccountsOverridden: boolean;
  accessibleCount: number;
  inaccessible: { id: number; name: string }[];
  /** Haushaltstitel; plannedAmount ist bereits der wirksame Ansatz (siehe effectivePlannedAmount). */
  incomeTops: PlanItem[];
  expenseTops: PlanItem[];
  /** davon-Positionen eines Haushaltstitels. */
  childrenOf: (id: number) => PlanItem[];
  cardRows: AntragRow[];
  live: ExpenseView;
  actual: ExpenseView;
  /** Einnahmen aus dem verknüpften Kassenbuch; null ohne (lesbares) Kassenbuch. */
  income: IncomeView | null;
};

/**
 * Einnahmen einer Finanzübersicht: je Einnahmetitel der Ansatz und die im Kassenbuch
 * gebuchten Einnahmen. Für Einnahmen gibt es keine Einplanung, deshalb auch keine
 * Prognose: „eingegangen“ ist immer der gebuchte Stand. Der Anfangsbestand (Übertrag
 * aus dem Vorjahr) ist keine Buchung; ist ihm ein Einnahmetitel zugeordnet, zählt er
 * dort als eingegangen.
 */
export type IncomeView = {
  /** rows[].spent = eingegangen (Buchungen, beim zugeordneten Titel einschließlich Anfangsbestand). */
  view: ExpenseView;
  /** Summe der gebuchten Einnahmen (ohne Anfangsbestand). */
  bookedTotal: number;
  openingBalance: number | null;
  openingBalanceTitle: string | null;
  /** Anfangsbestand + gebuchte Einnahmen − tatsächliche Ausgaben. */
  balance: number;
  /** Anfangsbestand + gebuchte Einnahmen − Live-Ausgaben (einschließlich offener Einplanungen). */
  forecastBalance: number;
};

const mapTotal = (map: Map<string, number>) => [...map.values()].reduce((sum, value) => sum + value, 0);

export function buildIncomeView(incomeTops: PlanItem[], childrenOf: (id: number) => PlanItem[], income: IncomeProjection | null | undefined, actual: Map<string, number>, live: Map<string, number>): IncomeView | null {
  if (!income) return null;
  const received = new Map(income.received);
  const bookedTotal = mapTotal(received);
  const opening = income.openingBalance ?? 0;
  if (income.openingBalance != null && income.openingBalanceTitle) received.set(income.openingBalanceTitle, (received.get(income.openingBalanceTitle) ?? 0) + income.openingBalance);
  return {
    view: buildRows(incomeTops, childrenOf, received),
    bookedTotal,
    openingBalance: income.openingBalance,
    openingBalanceTitle: income.openingBalanceTitle,
    balance: opening + bookedTotal - mapTotal(actual),
    forecastBalance: opening + bookedTotal - mapTotal(live),
  };
}

/** Lädt alle Daten der vier Finanz-Views (für Anzeige und Export). */
export async function loadFinanceData(fb: FinanceBoard): Promise<FinanceData> {
  const items = await db
    .select()
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, fb.id)))
    .orderBy(asc(financePlanItems.position));
  const childrenOf = (pid: number) => items.filter((i) => i.parentId === pid);
  // Haushaltstitel mit wirksamem Ansatz (Summe der davon-Beträge, sonst eingetragen).
  const tops = items
    .filter((i) => i.parentId == null)
    .map((top) => ({ ...top, plannedAmount: effectivePlannedAmount(top, childrenOf(top.id)) }));
  const incomeTops = tops.filter((i) => i.kind === "income");
  const expenseTops = tops.filter((i) => i.kind === "expense");
  if (!fb.legacySources) {
    const projection = await accountFinanceProjection(fb);
    return {
      accountModel: { accountName: projection.accountName, year: fb.year!, cashbook: projection.cashbook, cashbookUnreadable: projection.cashbookUnreadable },
      accountNames: [projection.accountName],
      expenseAccountNames: [projection.accountName],
      expenseAccountsOverridden: false,
      accessibleCount: 0,
      inaccessible: [],
      incomeTops,
      expenseTops,
      childrenOf,
      cardRows: projection.cardRows,
      live: buildRows(expenseTops, childrenOf, projection.live),
      actual: buildRows(expenseTops, childrenOf, projection.actual),
      income: buildIncomeView(incomeTops, childrenOf, projection.income, projection.actual, projection.live),
    };
  }
  // Betroffene Konten (n:m) inkl. Namen — Karten mit EINEM dieser Konten zählen.
  const accountRows = await db
    .select({ id: accounts.id, name: accounts.name })
    .from(financeBoardAccounts)
    .innerJoin(accounts, trashAnd(activeRows.accounts, eq(accounts.id, financeBoardAccounts.accountId)))
    .where(eq(financeBoardAccounts.financeBoardId, fb.id))
    .orderBy(asc(accounts.name));
  const accountIds = accountRows.map((a) => a.id);
  const accountIdSet = new Set(accountIds);

  // Optionaler Konten-Override für die Ausgaben-Views — nur Konten zählen, die
  // weiterhin betroffene Konten sind (stale Einträge werden ignoriert). Ohne
  // gültigen Override gelten alle betroffenen Konten (= bisheriges Verhalten).
  const expenseAccountRows = await db
    .select({ id: accounts.id, name: accounts.name })
    .from(financeBoardExpenseAccounts)
    .innerJoin(accounts, trashAnd(activeRows.accounts, eq(accounts.id, financeBoardExpenseAccounts.accountId)))
    .where(eq(financeBoardExpenseAccounts.financeBoardId, fb.id))
    .orderBy(asc(accounts.name));
  const validOverride = expenseAccountRows.filter((a) => accountIdSet.has(a.id));
  const expenseAccountsOverridden = validOverride.length > 0;
  const expenseSet = new Set(
    expenseAccountsOverridden ? validOverride.map((a) => a.id) : accountIds,
  );

  const { accessible, inaccessible } = await resolveSourceBoards(fb);
  const accessibleIds = accessible.map((s) => s.id);
  const expiredStatuses = new Map(accessible.map((s) => [s.id, s.expiredStatusId]));

  const sourceCards =
    accessibleIds.length && accountIds.length
      ? await db
          .select({
            id: cards.id,
            boardId: cards.boardId,
            statusId: cards.statusId,
            budgetMode: cards.budgetMode,
            number: cards.number,
            budgetTitle: cards.budgetTitle,
            title: cards.title,
            applicant: cards.applicant,
            decisionRef: cards.decisionRef,
            instructionDate: cards.instructionDate,
            transferDate: cards.transferDate,
            approvedAmount: cards.approvedAmount,
            actualAmount: cards.actualAmount,
            accountId: cards.accountId,
          })
          .from(cards)
          .where(
            trashAnd(activeRows.cards, and(
              inArray(cards.boardId, accessibleIds),
              or(
                and(eq(cards.budgetMode, "single"), inArray(cards.accountId, accountIds)),
                and(eq(cards.budgetMode, "positions"), sql`exists (select 1 from ${cardBudgetPositions} where ${cardBudgetPositions.cardId} = ${cards.id} and ${inArray(cardBudgetPositions.accountId, accountIds)})`),
              ),
            )),
          )
      : [];

  const positionCardIds = sourceCards.filter((c) => c.budgetMode === "positions").map((c) => c.id);
  const positions = positionCardIds.length ? await db.select().from(cardBudgetPositions).where(trashAnd(activeRows.cardBudgetPositions, inArray(cardBudgetPositions.cardId, positionCardIds))).orderBy(asc(cardBudgetPositions.position)) : [];
  const byCard = new Map<number, typeof positions>();
  for (const row of positions) { const rows = byCard.get(row.cardId) ?? []; rows.push(row); byCard.set(row.cardId, rows); }
  const cardRows: AntragRow[] = sourceCards.map((c) => ({ ...c, budgetTitle: c.budgetMode === "positions" ? budgetTitles(byCard.get(c.id) ?? []) : c.budgetTitle })).filter((c) => !!c.budgetTitle);

  const liveByTitle = new Map<string, number>();
  const actualByTitle = new Map<string, number>();
  const expenseRows = sourceCards.flatMap((c) => {
    const expired = expiredStatuses.get(c.boardId) === c.statusId;
    const rows = c.budgetMode === "positions" ? byCard.get(c.id) ?? [] : [c];
    return rows.map((row) => ({ ...row, expired }));
  });
  for (const c of expenseRows) {
    const t = c.budgetTitle ?? "";
    if (!t) continue;
    // Ausgaben-Berechnung nur für die (ggf. eingeschränkten) Ausgaben-Konten.
    if (c.accountId == null || !expenseSet.has(c.accountId)) continue;
    if (!c.expired) {
      const live = c.actualAmount ?? c.approvedAmount ?? 0;
      liveByTitle.set(t, (liveByTitle.get(t) ?? 0) + live);
    }
    if (c.actualAmount != null) {
      actualByTitle.set(t, (actualByTitle.get(t) ?? 0) + c.actualAmount);
    }
  }

  const ledgerProjection = fb.cashbookId ? await cashbookFinanceProjection(fb,accessibleIds,accountIds) : null;
  return {
    accountNames: accountRows.map((a) => a.name),
    expenseAccountNames: expenseAccountsOverridden
      ? validOverride.map((a) => a.name)
      : accountRows.map((a) => a.name),
    expenseAccountsOverridden,
    accessibleCount: accessible.length,
    inaccessible,
    incomeTops,
    expenseTops,
    childrenOf,
    cardRows: ledgerProjection?.cardRows ?? cardRows,
    live: buildRows(expenseTops, childrenOf, ledgerProjection?.live ?? liveByTitle),
    actual: buildRows(expenseTops, childrenOf, ledgerProjection?.actual ?? actualByTitle),
    income: ledgerProjection ? buildIncomeView(incomeTops, childrenOf, ledgerProjection.income, ledgerProjection.actual, ledgerProjection.live) : null,
  };
}
