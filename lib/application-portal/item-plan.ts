// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Haushaltstitel je Antragsposition (Migration 0131): Bei Portal-Anträgen trägt jede
// Einplanungszeile optional den Bezug `itemId` auf eine Position der aktuellen Fassung.
// Der eingeplante Betrag einer Position ist ihr genehmigter, sonst ihr beantragter Betrag.
// Die Zeilen bleiben gewöhnliche Einplanungszeilen (Betrag, Konto, Titel), damit
// Finanzauswertung, Kassenbuch, Sitzungsvariablen und Korrekturen unverändert arbeiten.
// Reine Funktionen (auch im Browser nutzbar); Datenbankzugriffe in item-plan-db.ts.
import { BudgetPlanError, type BudgetPlanAllocation } from "@/lib/card-budget-plan";

export type PlanItem = { id: number; position?: number; annex: "A" | "B"; label: string; productName: string | null; requestedCents: number; approvedCents: number | null };

/** Eingeplanter Betrag einer Position: genehmigt, sonst beantragt. */
export const plannedItemAmount = (item: Pick<PlanItem, "approvedCents" | "requestedCents">) => item.approvedCents ?? item.requestedCents;

const itemKey = (item: Pick<PlanItem, "annex" | "label" | "productName">) => JSON.stringify([item.annex, item.label.trim(), (item.productName ?? "").trim()]);

/**
 * Positionen einer neuen Fassung, die einer bisherigen entsprechen: gleiche Anlage,
 * gleiche Bezeichnung und gleicher Produktname. Gleichartige Positionen werden in
 * ihrer Reihenfolge paarweise zugeordnet.
 */
export function matchCarriedItems(oldItems: PlanItem[], newItems: PlanItem[]): Map<number, number> {
  const pool = new Map<string, number[]>();
  for (const item of newItems) pool.set(itemKey(item), [...(pool.get(itemKey(item)) ?? []), item.id]);
  const result = new Map<number, number>();
  for (const item of oldItems) {
    const candidates = pool.get(itemKey(item));
    const next = candidates?.shift();
    if (next != null) result.set(item.id, next);
  }
  return result;
}

/**
 * Einplanung nach einer neuen Fassung: Konto und Titel wandern auf entsprechende neue
 * Positionen (Betrag = beantragt, da genehmigte Beträge neu entschieden werden), nicht
 * zuordenbare Positionszeilen entfallen, pauschale Zeilen bleiben unverändert.
 */
export function carryOverAllocations(allocations: BudgetPlanAllocation[], oldItems: PlanItem[], newItems: PlanItem[]): BudgetPlanAllocation[] {
  const matches = matchCarriedItems(oldItems, newItems);
  const byNew = new Map<number, BudgetPlanAllocation>();
  for (const row of allocations) {
    if (row.itemId == null) continue;
    const target = matches.get(row.itemId);
    if (target != null && !byNew.has(target)) byNew.set(target, row);
  }
  const carried = newItems.flatMap(item => {
    const row = byNew.get(item.id);
    return row ? [{ amount: plannedItemAmount(item), budgetTitle: row.budgetTitle, ...(row.accountId !== undefined ? { accountId: row.accountId } : {}), ...(row.davonId !== undefined ? { davonId: row.davonId } : {}), itemId: item.id }] : [];
  });
  return [...carried, ...allocations.filter(row => row.itemId == null)];
}

/** Positionszeile je Position (pauschale Zeilen ohne Bezug bleiben außen vor). */
export function allocationsByItem<T extends { itemId?: number }>(allocations: T[]): Map<number, T> {
  return new Map(allocations.flatMap(row => row.itemId != null ? [[row.itemId, row] as const] : []));
}

/**
 * Serverseitige Normalisierung einer Einplanung. Positionszeilen müssen auf Positionen
 * der aktuellen Fassung verweisen (je Position höchstens eine Zeile); ihr Betrag ergibt
 * sich immer aus der Position. Ohne `explicit` (REST/MCP, die keinen Positionsbezug
 * kennen) erben Zeilen ohne Bezug den Bezug der bisherigen Zeile: zuerst bei gleichem
 * Inhalt, sonst bei gleicher Zeilenzahl an gleicher Stelle. Reihenfolge: Positionszeilen
 * in Positionsreihenfolge, danach pauschale Zeilen.
 */
export function normalizeItemAllocations(input: BudgetPlanAllocation[], items: PlanItem[], before: BudgetPlanAllocation[], explicit: boolean): BudgetPlanAllocation[] {
  if (!items.length) {
    if (input.some(row => row.itemId != null)) throw new BudgetPlanError("Positionsbezüge sind nur bei Anträgen aus dem Antragsportal möglich.");
    return input;
  }
  const byId = new Map(items.map(item => [item.id, item]));
  const rows = input.map(row => ({ ...row }));
  const claimed = new Set<number>();
  rows.forEach((row, index) => {
    if (row.itemId == null) return;
    if (!byId.has(row.itemId)) throw new BudgetPlanError(`Zeile ${index + 1}: Die Position gehört nicht zur aktuellen Fassung. Bitte neu laden.`);
    if (claimed.has(row.itemId)) throw new BudgetPlanError(`Zeile ${index + 1}: Je Position ist nur ein Haushaltstitel möglich.`);
    claimed.add(row.itemId);
  });
  const same = (a: BudgetPlanAllocation, b: BudgetPlanAllocation, strictDavon: boolean) =>
    a.amount === b.amount
    && a.budgetTitle === b.budgetTitle
    && (a.accountId ?? null) === (b.accountId ?? null)
    && (strictDavon ? (a.davonId ?? null) === (b.davonId ?? null) : (b.davonId === undefined || (a.davonId ?? null) === (b.davonId ?? null)));
  if (!explicit) {
    const previous = before.filter(row => row.itemId != null && byId.has(row.itemId) && !claimed.has(row.itemId));
    // REST/MCP rows carry no davon position: compare without it and inherit it below.
    for (const row of rows) {
      if (row.itemId != null) continue;
      const match = previous.find(old => !claimed.has(old.itemId!) && same(old, row, false));
      if (match) { row.itemId = match.itemId; claimed.add(match.itemId!); }
    }
    if (rows.length === before.length) rows.forEach((row, index) => {
      const old = before[index];
      if (row.itemId == null && old?.itemId != null && byId.has(old.itemId) && !claimed.has(old.itemId)) { row.itemId = old.itemId; claimed.add(old.itemId); }
    });
    // An inherited binding keeps its davon position as long as title and account are unchanged.
    const previousByItem = allocationsByItem(before);
    for (const row of rows) {
      const old = row.itemId == null ? undefined : previousByItem.get(row.itemId);
      if (row.davonId === undefined && old?.davonId != null && old.budgetTitle === row.budgetTitle && (old.accountId ?? null) === (row.accountId ?? null)) row.davonId = old.davonId;
    }
  }
  // Portal applications plan per item regardless of `explicit`: an unbound row may only be a
  // previously stored flat row (multiset); otherwise its amount would bypass `plannedItemAmount`.
  const flatLeft = before.filter(row => row.itemId == null);
  rows.forEach((row, index) => {
    if (row.itemId != null) return;
    const match = flatLeft.findIndex(old => same(old, row, explicit));
    if (match < 0) throw new BudgetPlanError(`Zeile ${index + 1}: Bei Anträgen aus dem Antragsportal gehört jede Zeile zu einer Antragsposition. Titel- oder Kontowechsel bitte ohne gleichzeitiges Hinzufügen oder Entfernen von Zeilen übermitteln.`);
    flatLeft.splice(match, 1);
  });
  const position = (id: number) => items.findIndex(item => item.id === id);
  const linked = rows.filter(row => row.itemId != null).map(row => ({ ...row, amount: plannedItemAmount(byId.get(row.itemId!)!) }))
    .sort((a, b) => position(a.itemId!) - position(b.itemId!));
  return [...linked, ...rows.filter(row => row.itemId == null)];
}

/**
 * REST/MCP: flat rows cannot express their davon position. A row without one inherits it from a
 * stored flat row with the same title and account (exact amount preferred, each stored row once).
 */
export function inheritFlatDavon(rows: BudgetPlanAllocation[], before: BudgetPlanAllocation[]): BudgetPlanAllocation[] {
  const stored = before.filter(row => row.itemId == null);
  const used = new Set<number>();
  const sameTitle = (old: BudgetPlanAllocation, row: BudgetPlanAllocation) => old.budgetTitle === row.budgetTitle && (old.accountId ?? null) === (row.accountId ?? null);
  return rows.map(row => {
    if (row.itemId != null || row.davonId !== undefined) return row;
    let index = stored.findIndex((old, i) => !used.has(i) && sameTitle(old, row) && old.amount === row.amount);
    if (index < 0) index = stored.findIndex((old, i) => !used.has(i) && sameTitle(old, row));
    if (index < 0) return row;
    used.add(index);
    return stored[index].davonId != null ? { ...row, davonId: stored[index].davonId } : row;
  });
}

/** Hinweis für Antragstellende: gemeinsamer Wortlaut für Statusseite, Assistent, Upload und Bescheid. */
export const RECEIPT_TITLE_NOTICE = "Gegenstände aus verschiedenen Haushaltstiteln dürfen niemals auf derselben Quittung stehen.";
