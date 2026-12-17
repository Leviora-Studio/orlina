// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Haushaltstitel je Antragsposition: Zuordnung, Übernahme in neue Fassungen und
// Normalisierung der Einplanung (reine Funktionen, keine Datenbank).
import { test } from "node:test";
import assert from "node:assert/strict";
import { carryOverAllocations, matchCarriedItems, normalizeItemAllocations, plannedItemAmount, type PlanItem } from "../lib/application-portal/item-plan";
import { BudgetPlanError, parseBudgetPlan } from "../lib/card-budget-plan";
import { decisionFingerprint } from "../lib/application-portal/versions";

const item = (id: number, annex: "A" | "B", label: string, productName: string | null, requestedCents: number, approvedCents: number | null = null): PlanItem => ({ id, annex, label, productName, requestedCents, approvedCents });

test("planned item amount is the approved amount, else the requested amount", () => {
  assert.equal(plannedItemAmount(item(1, "B", "Snacks", null, 4000)), 4000);
  assert.equal(plannedItemAmount(item(1, "B", "Snacks", null, 4000, 3000)), 3000);
  assert.equal(plannedItemAmount(item(1, "B", "Snacks", null, 4000, 0)), 0);
});

test("items match across versions by annex, label and product name, pairing duplicates in order", () => {
  const oldItems = [item(1, "B", "Snacks", null, 4000), item(2, "A", "Grill", "Metro", 15000), item(3, "B", "Becher", null, 500), item(4, "B", "Becher", null, 600)];
  const newItems = [item(11, "A", "Grill", "Metro", 18000), item(12, "B", "Becher", null, 700), item(13, "B", "Snacks ", null, 4000), item(14, "A", "Grill", "Obi", 15000)];
  const matches = matchCarriedItems(oldItems, newItems);
  assert.equal(matches.get(2), 11);
  assert.equal(matches.get(3), 12);
  assert.equal(matches.has(4), false, "second duplicate has no counterpart");
  assert.equal(matches.get(1), 13, "surrounding whitespace is ignored");
});

test("carry-over moves account and title to matching new items, drops unmatched rows and keeps flat rows", () => {
  const oldItems = [item(1, "B", "Snacks", null, 4000, 3500), item(2, "A", "Grill", "Metro", 15000, 15000)];
  const newItems = [item(11, "A", "Grill", "Metro", 18000), item(12, "B", "Getränke", null, 2000)];
  const next = carryOverAllocations([
    { amount: 3500, budgetTitle: "1200", accountId: 1, itemId: 1 },
    { amount: 15000, budgetTitle: "1300", accountId: 2, itemId: 2 },
    { amount: 999, budgetTitle: "9000", accountId: 1 },
  ], oldItems, newItems);
  assert.deepEqual(next, [
    { amount: 18000, budgetTitle: "1300", accountId: 2, itemId: 11 },
    { amount: 999, budgetTitle: "9000", accountId: 1 },
  ]);
});

test("normalisation forces item amounts, orders by position and validates item references", () => {
  const items = [item(1, "B", "Snacks", null, 4000, 3000), item(2, "A", "Grill", null, 15000)];
  const storedFlat = [{ amount: 500, budgetTitle: "9000", accountId: 1 }];
  const rows = normalizeItemAllocations(parseBudgetPlan([
    { amount: "1", budgetTitle: "1300", accountId: 2, itemId: 2 },
    { amount: "1", budgetTitle: "1200", accountId: 1, itemId: 1 },
    { amount: "5", budgetTitle: "9000", accountId: 1 },
  ]), items, storedFlat, true);
  assert.deepEqual(rows, [
    { amount: 3000, budgetTitle: "1200", accountId: 1, itemId: 1 },
    { amount: 15000, budgetTitle: "1300", accountId: 2, itemId: 2 },
    { amount: 500, budgetTitle: "9000", accountId: 1 },
  ]);
  assert.throws(() => normalizeItemAllocations([{ amount: 500, budgetTitle: "9000", accountId: 1 }], items, [], true), BudgetPlanError, "new unbound flat rows are rejected even with explicitItems");
  assert.throws(() => normalizeItemAllocations([{ amount: 1, budgetTitle: "1", accountId: 1, itemId: 99 }], items, [], true), BudgetPlanError);
  assert.throws(() => normalizeItemAllocations([{ amount: 1, budgetTitle: "1", accountId: 1, itemId: 1 }, { amount: 1, budgetTitle: "2", accountId: 1, itemId: 1 }], items, [], true), BudgetPlanError);
  assert.throws(() => normalizeItemAllocations([{ amount: 1, budgetTitle: "1", accountId: 1, itemId: 1 }], [], [], true), BudgetPlanError, "manual cards have no item references");
});

test("API writes without item references inherit them from the stored plan", () => {
  const items = [item(1, "B", "Snacks", null, 4000), item(2, "A", "Grill", null, 15000)];
  const before = [{ amount: 4000, budgetTitle: "1200", accountId: 1, itemId: 1 }, { amount: 15000, budgetTitle: "1300", accountId: 2, itemId: 2 }];
  // Gleicher Inhalt in anderer Reihenfolge: Zuordnung über den Inhalt.
  const same = normalizeItemAllocations([{ amount: 15000, budgetTitle: "1300", accountId: 2 }, { amount: 4000, budgetTitle: "1200", accountId: 1 }], items, before, false);
  assert.deepEqual(same.map((row) => row.itemId), [1, 2]);
  // Geänderter Titel bei gleicher Zeilenzahl: Zuordnung über die Stelle.
  const changed = normalizeItemAllocations([{ amount: 4000, budgetTitle: "1250", accountId: 1 }, { amount: 15000, budgetTitle: "1300", accountId: 2 }], items, before, false);
  assert.deepEqual(changed.map((row) => [row.itemId, row.budgetTitle]), [[1, "1250"], [2, "1300"]]);
  // Die Weboberfläche sendet Bezüge ausdrücklich: keine Vererbung, und neue pauschale Zeilen sind unzulässig.
  assert.throws(() => normalizeItemAllocations([{ amount: 4000, budgetTitle: "1200", accountId: 1 }], items, before, true), BudgetPlanError);
});

test("decision fingerprint covers planned titles but stays unchanged without titles", () => {
  const base = { decision: "approved", versionId: 7, items: [{ id: 1, approvedCents: 100 }], applicantNote: null };
  const plain = decisionFingerprint(base);
  assert.equal(decisionFingerprint({ ...base, titles: new Map() }), plain);
  const titled = decisionFingerprint({ ...base, titles: new Map([[1, "1200"]]) });
  assert.notEqual(titled, plain);
  assert.notEqual(decisionFingerprint({ ...base, titles: new Map([[1, "1300"]]) }), titled);
});
