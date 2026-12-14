// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRows, canCarryYearEndReserve, davonLabel, davonSum, davonSumWithinLimit, effectivePlannedAmount, freeAmount, isSumOfDavon, parseYearEndReserveInput, reserveShortfall, reserveTitles, summarizeExpenses, type PlanItem } from "../lib/finance-plan";
import type { FinanceData } from "../lib/finance-data";
import { buildFinanceTable } from "../lib/finance-export";

const item = (id: number, parentId: number | null, haushaltstitel: string, title: string, plannedAmount: number | null, yearEndReserve: number | null = null): PlanItem =>
  ({ id, financeBoardId: 1, parentId, kind: "expense", haushaltstitel, title, plannedAmount, position: id, yearEndReserve });

test("a title's Ansatz is the sum of its davon amounts as soon as one is set", () => {
  assert.equal(davonSum([]), null);
  assert.equal(davonSum([{ plannedAmount: null }, { plannedAmount: null }]), null, "davon items without amounts keep the entered Ansatz");
  assert.equal(davonSum([{ plannedAmount: 1500 }, { plannedAmount: null }, { plannedAmount: 0 }]), 1500);
  assert.equal(davonSum([{ plannedAmount: 0 }]), 0, "a real zero is a davon amount");
  assert.equal(effectivePlannedAmount({ plannedAmount: 9000 }, []), 9000);
  assert.equal(effectivePlannedAmount({ plannedAmount: 9000 }, [{ plannedAmount: null }]), 9000);
  assert.equal(effectivePlannedAmount({ plannedAmount: 9000 }, [{ plannedAmount: 2500 }, { plannedAmount: 500 }]), 3000, "a stale stored Ansatz is replaced by the sum");
  assert.equal(effectivePlannedAmount({ plannedAmount: null }, [{ plannedAmount: 700 }]), 700);
  assert.equal(isSumOfDavon([{ plannedAmount: null }]), false);
  assert.equal(isSumOfDavon([{ plannedAmount: 1 }]), true);
  assert.equal(davonSumWithinLimit(2_000_000_000), true);
  assert.equal(davonSumWithinLimit(2_000_000_001), false);
  assert.equal(davonLabel("Erstiwoche"), "davon Erstiwoche");
  assert.equal(davonLabel("  "), "davon (ohne Bezeichnung)");
});

test("spending stays on the title number; legacy numbers of davon items keep counting", () => {
  const items = [item(1, null, "1200", "Kultur", 99), item(2, 1, "", "Konzerte", 1000), item(3, 1, "1220", "Erstiwoche", 500), item(4, null, "1300", "Bildung", 400)];
  const childrenOf = (id: number) => items.filter(i => i.parentId === id);
  const view = buildRows(items.filter(i => i.parentId == null), childrenOf, new Map([["1200", 300], ["1220", 200], ["9999", 50]]));
  const [kultur, bildung] = view.rows;
  assert.equal(kultur.planned, 1500, "title Ansatz = sum of davon amounts");
  assert.equal(kultur.spent, 500, "title includes legacy davon numbers once");
  assert.deepEqual(kultur.children.map(c => [c.title, c.haushaltstitel, c.spent, c.ownSpending]), [["Konzerte", "", 0, false], ["Erstiwoche", "1220", 200, true]]);
  assert.equal(bildung.planned, 400, "without davon items the entered Ansatz applies");
  assert.equal(view.spentTotal, 500);
  assert.deepEqual(view.unmatched, [{ title: "9999", spent: 50 }]);
});

test("exports list davon items as indented sub rows without own title numbers", () => {
  const items = [item(1, null, "1200", "Kultur", 1500), item(2, 1, "", "Konzerte", 1000), item(3, 1, "1220", "Erstiwoche", 500)];
  const childrenOf = (id: number) => items.filter(i => i.parentId === id);
  const view = buildRows([items[0]], childrenOf, new Map([["1220", 200]]));
  const data = { incomeTops: [], expenseTops: [items[0]], childrenOf, live: view, actual: view, cardRows: [] } as unknown as FinanceData;
  const plan = buildFinanceTable("plan", data).rows.filter(r => !Array.isArray(r) && (r.style === "top" || r.style === "sub"));
  assert.deepEqual(plan.map(r => !Array.isArray(r) && [r.style, r.cells[0], String(r.cells[1]).trim(), r.cells[2]]), [
    ["top", "1200", "Kultur", 15],
    ["sub", "", "davon Konzerte", 10],
    ["sub", "", "davon Erstiwoche (bisherige Titelnummer 1220)", 5],
  ]);
  const live = buildFinanceTable("live", data).rows.filter(r => !Array.isArray(r) && r.style === "sub");
  assert.deepEqual(live.map(r => !Array.isArray(r) && r.cells.slice(2)), [[10, null, null], [5, 2, 3]], "davon items without own number have no own spending");
});

test("year-end reserve: free amount, shortfall and totals with davon sums and legacy numbers", () => {
  const items = [
    item(1, null, "1200", "Kultur", 99, 300), item(2, 1, "", "Konzerte", 1000), item(3, 1, "1220", "Erstiwoche", 500),
    item(4, null, "1300", "Bildung", 400, 100),
    item(5, null, "1400", "Sport", 800),
  ];
  const childrenOf = (id: number) => items.filter(i => i.parentId === id);
  const view = buildRows(items.filter(i => i.parentId == null), childrenOf, new Map([["1200", 900], ["1220", 400], ["1300", 250], ["1400", 900], ["9999", 50]]));
  const [kultur, bildung, sport] = view.rows;
  assert.equal(kultur.planned, 1500, "Ansatz = sum of davon amounts");
  assert.equal(kultur.spent, 1300, "title includes the legacy davon number");
  assert.equal(kultur.reserve, 300);
  assert.equal(freeAmount(kultur.planned, kultur.spent, kultur.reserve), -100, "1500 - 1300 - 300");
  assert.equal(reserveShortfall(kultur), 100, "spending eats 100 of the reserve although the rest (200) is still positive");
  assert.deepEqual(kultur.children.map(c => (c as { reserve?: unknown }).reserve), [undefined, undefined], "davon items never carry a reserve");
  assert.equal(freeAmount(bildung.planned, bildung.spent, bildung.reserve), 50);
  assert.equal(reserveShortfall(bildung), 0);
  assert.equal(sport.reserve, null);
  assert.equal(freeAmount(sport.planned, sport.spent, sport.reserve), -100, "without reserve free = rest");
  assert.equal(reserveShortfall(sport), 0, "overspending without reserve is no reserve warning");
  const summary = summarizeExpenses(view);
  assert.equal(summary.plannedTotal, 2700);
  assert.equal(summary.spentTotal, 2500, "deduplicated spending plus unmatched");
  assert.equal(summary.restTotal, 200);
  assert.equal(summary.reserveTotal, 400, "multiple reserves add up");
  assert.equal(summary.freeTotal, -200);
  assert.equal(summary.hasReserve, true);
  assert.deepEqual(summary.atRisk.map(w => [w.haushaltstitel, w.shortfall, w.reserve]), [["1200", 100, 300]]);
  assert.equal(summarizeExpenses(buildRows([items[4]], childrenOf, new Map())).hasReserve, false);
  // Reserve without Ansatz: everything above zero spending already eats the reserve.
  assert.equal(freeAmount(null, 0, 500), -500);
  assert.equal(freeAmount(null, 0, null), null);
  assert.equal(reserveShortfall({ planned: 1000, spent: 0, reserve: 0 }), 0, "a zero reserve never warns");
});

test("only top-level expense titles carry a reserve; income titles are ignored in calculations", () => {
  assert.equal(canCarryYearEndReserve({ parentId: null, kind: "expense" }), true);
  assert.equal(canCarryYearEndReserve({ parentId: 1, kind: "expense" }), false);
  assert.equal(canCarryYearEndReserve({ parentId: null, kind: "income" }), false);
  const income = { ...item(1, null, "0100", "Beiträge", 500), kind: "income" as const, yearEndReserve: 100 };
  assert.equal(buildRows([income], () => [], new Map()).rows[0].reserve, null);
  const titles = reserveTitles([income, item(2, null, "1200", "Kultur", 99, 50), item(3, null, "1300", "", 10)], (id) => id === 2 ? [{ plannedAmount: 700 }] : []);
  assert.deepEqual(titles, [{ id: 2, label: "1200 Kultur", planned: 700, reserve: 50 }, { id: 3, label: "1300 (ohne Bezeichnung)", planned: 10, reserve: null }]);
});

test("reserve input requires a title and a non-negative amount within the limit", () => {
  const fd = (entries: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(entries)) f.set(k, v); return f; };
  assert.deepEqual(parseYearEndReserveInput(fd({ itemId: "7", amount: "1.234,50" }), null), { itemId: 7, amount: 123450, previous: null });
  assert.deepEqual(parseYearEndReserveInput(fd({ itemId: "7", amount: "0" }), 3), { itemId: 7, amount: 0, previous: 3 });
  assert.ok("error" in parseYearEndReserveInput(fd({ itemId: "", amount: "5" }), null));
  assert.ok("error" in parseYearEndReserveInput(fd({ itemId: "7", amount: "" }), null), "an empty amount is not silently stored");
  assert.ok("error" in parseYearEndReserveInput(fd({ itemId: "7", amount: "-5" }), null));
  assert.ok("error" in parseYearEndReserveInput(fd({ itemId: "7", amount: "20000000,01" }), null));
  assert.ok("error" in parseYearEndReserveInput(fd({ itemId: "7", amount: "5" }), 0));
});

test("exports add reserve columns, totals and a warning note only when a reserve exists", () => {
  const items = [item(1, null, "1200", "Kultur", 1500, 300), item(2, 1, "", "Konzerte", 1500), item(3, null, "1300", "Bildung", 400)];
  const childrenOf = (id: number) => items.filter(i => i.parentId === id);
  const tops = items.filter(i => i.parentId == null);
  const view = buildRows(tops, childrenOf, new Map([["1200", 1300], ["1300", 100]]));
  const data = { incomeTops: [], expenseTops: tops, childrenOf, live: view, actual: view, cardRows: [] } as unknown as FinanceData;
  const plan = buildFinanceTable("plan", data);
  assert.deepEqual(plan.columns.map(c => c.header), ["Haushaltstitel", "Bezeichnung", "Geplant (€)", "Restbetrag Jahresende (€)"]);
  const planRows = plan.rows.flatMap(r => Array.isArray(r) ? [] : [r.cells]);
  assert.deepEqual(planRows.find(c => c[0] === "1200"), ["1200", "Kultur", 15, 3]);
  assert.deepEqual(planRows.find(c => c[0] === "1300"), ["1300", "Bildung", 4, null]);
  assert.deepEqual(planRows.at(-1), ["", "Ausgaben frei planbar (Ansatz - Restbetrag zum Jahresende)", 16, null]);
  const live = buildFinanceTable("live", data);
  assert.deepEqual(live.columns.slice(5).map(c => c.header), ["Restbetrag Ziel (€)", "Frei verfügbar (€)"]);
  const liveRows = live.rows.flatMap(r => Array.isArray(r) ? [] : [r]);
  assert.deepEqual(liveRows.find(r => r.cells[0] === "1200")!.cells, ["1200", "Kultur", 15, 13, 2, 3, -1]);
  assert.deepEqual(liveRows.find(r => r.style === "sub")!.cells.slice(5), [null, null]);
  assert.deepEqual(liveRows.find(r => r.style === "total")!.cells, ["", "Summe", 19, 14, 5, 3, 2]);
  assert.deepEqual(live.notes, ["Restbetrag unterschritten: 1200 Kultur (Ziel 3,00 €, es fehlen 1,00 €)"]);
  const plain = { ...data, expenseTops: [items[2]], live: buildRows([items[2]], childrenOf, new Map()) } as unknown as FinanceData;
  assert.equal(buildFinanceTable("live", plain).columns.length, 5, "without reserves the table is unchanged");
  assert.equal(buildFinanceTable("live", plain).notes, undefined);
  assert.equal(buildFinanceTable("plan", plain).columns.length, 3);
});
