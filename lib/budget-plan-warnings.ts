// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Hinweise vor dem Speichern einer Einplanung: Würde die neue Einplanung einen
// Haushaltstitel überplanen (Live-Ausgaben über dem Ansatz) oder – auf Grundlage
// der bereits verbindlichen Buchungen – überbuchen? Die Prüfung blockiert nie;
// sie liefert nur Hinweise für einen Bestätigungsdialog (writeBudgetPlan bleibt
// unverändert maßgeblich, REST/MCP prüfen nicht).
import { and as trashAnd, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, boards, cardBudgetPlans, cardBudgetPositions, cards, financePlanItems, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { canEditBoard } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { noForecastStatusIds } from "@/lib/application-board-roles";
import { parseBudgetPlan, type BudgetPlanAllocation } from "@/lib/card-budget-plan";
import { currentVersion, versionItems } from "@/lib/application-portal/versions";
import { normalizeItemAllocations } from "@/lib/application-portal/item-plan";
import { accountFinanceBoardId, cardPlanYear } from "@/lib/finance-accounts";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { accountFinanceProjection } from "@/lib/finance-account-data";
import { canAccessFinanceBoard, getFinanceBoardById } from "@/lib/finance";
import { effectivePlannedAmount } from "@/lib/finance-plan";

/**
 * `overbooked`: gebuchte Ausgaben + noch offene neue Einplanung übersteigen den Ansatz
 * (schließt eine Überplanung ein). `overplanned`: Live-Ausgaben (Buchungen + alle
 * offenen Einplanungen) übersteigen nach der Einplanung den Ansatz. `reserve`: Ansatz
 * wird eingehalten, aber die Live-Ausgaben greifen den Restbetrag zum Jahresende an
 * (frei verfügbar = Ansatz − Live-Ausgaben − Restbetrag < 0).
 * Hinweise (samt Beträgen) nur mit Lesezugriff auf die Finanzübersicht des Kontos.
 */
export type BudgetPlanWarning = {
  level: "overbooked" | "overplanned" | "reserve";
  accountName: string;
  budgetTitle: string;
  titleName: string;
  planned: number | null;
  liveAfter: number | null;
  bookedAfter: number | null;
  /** Restbetrag zum Jahresende des Titels (null = keiner festgelegt oder keine Beträge sichtbar). */
  reserve: number | null;
};

const LEVEL_ORDER: Record<BudgetPlanWarning["level"], number> = { overbooked: 0, overplanned: 1, reserve: 2 };

type Row = { amount: number; budgetTitle: string; accountId?: number | null };
const add = (map: Map<string, number>, key: string, value: number) => map.set(key, (map.get(key) ?? 0) + value);

/** Wirksamer Ansatz je Titelnummer (nur Ausgaben); Altbestände mit eigener Nummer am Unterpunkt nur ohne Haupttitel. */
async function titleBudgets(financeBoardId: number) {
  const items = await db.select().from(financePlanItems).where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, financeBoardId)));
  const result = new Map<string, { planned: number; name: string; reserve: number }>();
  const tops = items.filter(item => item.parentId == null && item.kind === "expense" && item.haushaltstitel.trim());
  for (const top of tops) {
    const planned = effectivePlannedAmount(top, items.filter(item => item.parentId === top.id));
    if (planned == null) continue;
    const entry = result.get(top.haushaltstitel);
    result.set(top.haushaltstitel, { planned: (entry?.planned ?? 0) + planned, name: entry?.name ?? top.title, reserve: (entry?.reserve ?? 0) + (top.yearEndReserve ?? 0) });
  }
  for (const child of items.filter(item => item.parentId != null && item.kind === "expense" && item.haushaltstitel.trim() && item.plannedAmount != null)) {
    if (!tops.some(top => top.haushaltstitel === child.haushaltstitel) && !result.has(child.haushaltstitel)) result.set(child.haushaltstitel, { planned: child.plannedAmount!, name: child.title, reserve: 0 });
  }
  return result;
}

export async function budgetPlanWarnings(user: User, cardId: number, input: unknown, options: { explicitItems?: boolean } = {}): Promise<BudgetPlanWarning[]> {
  if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647) return [];
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
  if (!card) return [];
  const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId)));
  if (!board?.isApplicationBoard || board.inventoryBoardId != null || !await canEditBoard(user, board)) return [];
  // Abgeschlossene, verfallene, abgelehnte oder zurückgezogene Anträge zählen nicht in den Live-Ausgaben.
  if (noForecastStatusIds(board).includes(card.statusId)) return [];

  const [current] = await db.select().from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cardId)));
  const before = current?.allocations ?? [];
  // Hidden legacy card fields never feed the check (like writeBudgetPlan): otherwise the warning
  // (account name, threshold) would reveal the hidden account or amounts.
  const visible = await getVisibleFieldKeys(board.id);
  const defaultAccountId = board.defaultAccountId ?? (board.legacyFinanceFields && visible.has("account") ? card.accountId : null);
  const version = await currentVersion(cardId);
  const items = version ? await versionItems(version.id) : [];
  let next: BudgetPlanAllocation[];
  try { next = normalizeItemAllocations(parseBudgetPlan(input, defaultAccountId), items, before, options.explicitItems === true); }
  catch { return []; } // Ungültige Eingaben meldet erst das Speichern.
  // Ohne bisherige Einplanung zählen in der Finanzübersicht noch Altwerte (Positionen bzw. Einzelwerte).
  const legacy = (row: { approvedAmount: number | null; budgetTitle: string | null; accountId: number | null }): Row => ({
    amount: visible.has("approved_amount") ? row.approvedAmount ?? 0 : 0,
    budgetTitle: visible.has("budget_title") ? row.budgetTitle ?? "" : "",
    accountId: visible.has("account") ? row.accountId : null,
  });
  const old: Row[] = current ? before
    : card.budgetMode === "positions" ? (await db.select().from(cardBudgetPositions).where(trashAnd(activeRows.cardBudgetPositions, eq(cardBudgetPositions.cardId, cardId)))).map(legacy)
    : [legacy(card)];

  const year = await cardPlanYear(cardId);
  // Only accounts the shared writer would accept for this board (writeBudgetPlan): board selection,
  // otherwise the fiscal year's accounts, otherwise all; accounts already stored on the plan stay valid.
  // null = no restriction (board without selection outside a fiscal year); [] = a fiscal year without accounts.
  const allowed = await boardAllowedAccountIds(board);
  const permitted = (accountId: number) => allowed === null || allowed.includes(accountId) || before.some(row => row.accountId === accountId);
  const requested = [...new Set(next.flatMap(row => row.accountId && permitted(row.accountId) ? [row.accountId] : []))];
  if (!requested.length) return [];
  const accountNames = new Map((await db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(trashAnd(activeRows.accounts, inArray(accounts.id, requested)))).map(row => [row.id, row.name]));
  const accountIds = requested.filter(id => accountNames.has(id));
  const warnings: BudgetPlanWarning[] = [];
  for (const accountId of accountIds) {
    const financeBoardId = await accountFinanceBoardId(accountId, year);
    const fb = financeBoardId == null ? undefined : await getFinanceBoardById(financeBoardId);
    // Without read access to the finance overview there is no warning at all: even a bare threshold
    // classification would let a writer probe the remaining budget/reserve of the title.
    if (!fb || fb.legacySources || !await canAccessFinanceBoard(user, fb)) continue;
    const budgets = await titleBudgets(fb.id);
    if (!budgets.size) continue;
    const projection = await accountFinanceProjection(fb);
    const paid = projection.paidByCard.get(cardId) ?? new Map<string, number>();
    const oldPlanned = new Map<string, number>(), newPlanned = new Map<string, number>();
    for (const row of old) if (row.accountId === accountId && row.budgetTitle) add(oldPlanned, row.budgetTitle, row.amount);
    for (const row of next) if (row.accountId === accountId && row.budgetTitle) add(newPlanned, row.budgetTitle, row.amount);
    for (const [title, plannedNow] of newPlanned) {
      const budget = budgets.get(title);
      if (!budget) continue;
      const already = paid.get(title) ?? 0;
      const oldMissing = Math.max(0, (oldPlanned.get(title) ?? 0) - already), newMissing = Math.max(0, plannedNow - already);
      // Nur Titel, deren Einplanung durch diese Änderung tatsächlich wächst.
      if (newMissing <= oldMissing) continue;
      const liveAfter = (projection.live.get(title) ?? 0) - oldMissing + newMissing;
      const bookedAfter = (projection.actual.get(title) ?? 0) + newMissing;
      const level = bookedAfter > budget.planned ? "overbooked" : liveAfter > budget.planned ? "overplanned"
        : budget.reserve > 0 && liveAfter > budget.planned - budget.reserve ? "reserve" : null;
      if (!level) continue;
      warnings.push({
        level, accountName: accountNames.get(accountId) ?? "—", budgetTitle: title, titleName: budget.name,
        planned: budget.planned, liveAfter, bookedAfter,
        reserve: budget.reserve > 0 ? budget.reserve : null,
      });
    }
  }
  return warnings.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
}
