// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { type FinanceData } from "@/lib/finance-data";
import { type Cell, type Row, type Table } from "@/lib/export";
import { davonLabel, freeAmount, planTitleLabel, summarizeExpenses } from "@/lib/finance-plan";
import { formatCents } from "@/lib/money";

const eur = (cents: number | null | undefined) =>
  cents == null ? null : cents / 100;

// Einrückung für davon-Positionen (in beiden Formaten als führende Leerzeichen).
const IND = "    ";

export const VIEW_TITLES: Record<string, string> = {
  plan: "Haushaltsplan",
  live: "Live-Ausgaben",
  actual: "Tatsächliche Ausgaben",
  income: "Einnahmen",
  antraege: "Anträge nach Haushaltstitel",
  antraege_nr: "Anträge nach Antragsnummer",
};

const HT = { header: "Haushaltstitel", width: 1.5 };
const dash = (s: string | null | undefined) => (s && s.trim() ? s : null);
/** „davon …“; eine bisherige eigene Titelnummer (Altbestand) bleibt als Hinweis sichtbar. */
const davonText = (title: string, legacyCode: string) =>
  davonLabel(title) + (legacyCode.trim() ? ` (bisherige Titelnummer ${legacyCode.trim()})` : "");

// View 1: Haushaltsplan — Einnahmen/Ausgaben getrennt, Abschnitts-Summen,
// Haushaltstitel mit eingerückten „davon …“-Positionen, abschließender Saldo.
// davon-Positionen haben keine eigene Titelnummer (die Spalte bleibt leer);
// der Ansatz des Titels ist bereits der wirksame Ansatz (Summe der davon-Beträge).
function planTable(data: FinanceData): Table {
  const sum = (tops: FinanceData["incomeTops"]) =>
    tops.reduce((s, t) => s + (t.plannedAmount ?? 0), 0);
  const incomeSum = sum(data.incomeTops);
  const expenseSum = sum(data.expenseTops);
  // Restbetrag zum Jahresende: eigene Spalte, sobald ein Ausgaben-Titel einen hat.
  const showReserve = data.expenseTops.some((t) => t.yearEndReserve != null);
  const reserveSum = data.expenseTops.reduce((s, t) => s + (t.yearEndReserve ?? 0), 0);
  const withReserve = (cells: Cell[], reserve: number | null | undefined): Cell[] =>
    showReserve ? [...cells, eur(reserve)] : cells;

  const rows: Row[] = [];
  const section = (label: string, tops: FinanceData["incomeTops"], total: number, reserve: number | null) => {
    rows.push({ cells: withReserve(["", label, eur(total)], reserve), style: "section" });
    for (const top of tops) {
      rows.push({
        cells: withReserve([top.haushaltstitel, top.title || "(ohne Bezeichnung)", eur(top.plannedAmount)], top.yearEndReserve),
        style: "top",
      });
      for (const k of data.childrenOf(top.id)) {
        rows.push({
          cells: withReserve(["", IND + davonText(k.title, k.haushaltstitel), eur(k.plannedAmount)], null),
          style: "sub",
        });
      }
    }
  };
  section("Einnahmen", data.incomeTops, incomeSum, null);
  section("Ausgaben", data.expenseTops, expenseSum, showReserve ? reserveSum : null);
  rows.push({
    cells: withReserve(["", "Saldo (Einnahmen - Ausgaben)", eur(incomeSum - expenseSum)], null),
    style: "total",
  });
  if (showReserve) {
    rows.push({
      cells: ["", "Ausgaben frei planbar (Ansatz - Restbetrag zum Jahresende)", eur(expenseSum - reserveSum), null],
      style: "total",
    });
  }

  return {
    title: "Haushaltsplan",
    columns: [
      HT,
      { header: "Bezeichnung", width: 6 },
      { header: "Geplant (€)", width: 1.8, money: true },
      ...(showReserve ? [{ header: "Restbetrag Jahresende (€)", width: 1.8, money: true }] : []),
    ],
    rows,
  };
}

// View 2/3: Live- / Tatsächliche Ausgaben — Ausgaben-Rollup gegen den Plan.
function expenseTable(title: string, view: FinanceData["live"]): Table {
  const summary = summarizeExpenses(view);
  const showReserve = summary.hasReserve;
  // Restbetrag (Ziel) und Frei verfügbar nur, wenn ein Haushaltstitel einen Restbetrag hat.
  const extra = (reserve: Cell, free: Cell): Cell[] => (showReserve ? [reserve, free] : []);
  const body: Row[] = [];
  for (const top of view.rows) {
    body.push({
      cells: [
        top.haushaltstitel,
        top.title || "(ohne Bezeichnung)",
        eur(top.planned),
        eur(top.spent),
        eur(top.planned != null ? top.planned - top.spent : null),
        ...extra(eur(top.reserve), eur(freeAmount(top.planned, top.spent, top.reserve))),
      ],
      style: "top",
    });
    for (const k of top.children) {
      // Ausgaben nur bei davon-Positionen mit bisheriger eigener Titelnummer.
      body.push({
        cells: [
          "",
          IND + davonText(k.title, k.haushaltstitel),
          eur(k.planned),
          k.ownSpending ? eur(k.spent) : null,
          k.ownSpending && k.planned != null ? eur(k.planned - k.spent) : null,
          ...extra(null, null),
        ],
        style: "sub",
      });
    }
  }

  let unmatchedSpent = 0;
  const umRows: Row[] = [];
  for (const u of view.unmatched) {
    unmatchedSpent += u.spent;
    umRows.push({ cells: ["", IND + u.title, null, eur(u.spent), null, ...extra(null, null)], style: "sub" });
  }

  const rows: Row[] = [
    { cells: ["", "Ausgaben"], style: "section" },
    ...body,
    ...(umRows.length
      ? [
          { cells: ["", "Ohne Haushaltstitel", null, eur(unmatchedSpent), null, ...extra(null, null)], style: "section" } as Row,
          ...umRows,
        ]
      : []),
    {
      // Dedupliziert (jeder Haushaltstitel einmal) — nicht die Oberpunkte aufsummieren.
      cells: ["", "Summe", eur(summary.plannedTotal), eur(summary.spentTotal), eur(summary.restTotal), ...extra(eur(summary.reserveTotal), eur(summary.freeTotal))],
      style: "total",
    },
  ];

  const notes = summary.atRisk.length
    ? [`Restbetrag unterschritten: ${summary.atRisk.map((w) => `${planTitleLabel(w)} (Ziel ${formatCents(w.reserve)}, es fehlen ${formatCents(w.shortfall)})`).join("; ")}`]
    : undefined;

  return {
    title,
    columns: [
      HT,
      { header: "Bezeichnung", width: 4.6 },
      { header: "Geplant (€)", width: 1.7, money: true },
      { header: "Ausgegeben (€)", width: 1.7, money: true },
      { header: "Rest (€)", width: 1.7, money: true },
      ...(showReserve
        ? [
            { header: "Restbetrag Ziel (€)", width: 1.7, money: true },
            { header: "Frei verfügbar (€)", width: 1.7, money: true },
          ]
        : []),
    ],
    rows,
    ...(notes ? { notes } : {}),
  };
}

// Requests remain one row each. A title display is never an allocation key.
function antraegeTable(data: FinanceData): Table {
  const rows: Row[] = [];
  let totApproved = 0;
  let totActual = 0;
  for (const c of [...data.cardRows.flatMap(c=>c.breakdown?c.breakdown.map(row=>({...c,budgetTitle:row.title,approvedAmount:row.outstanding,actualAmount:row.paid})): [c])].sort((a, b) => (a.budgetTitle ?? "").localeCompare(b.budgetTitle ?? "", "de", { numeric: true }))) {
      totApproved += c.approvedAmount ?? 0;
      totActual += c.actualAmount ?? 0;
      rows.push({
        cells: [
          c.number ?? null,
          dash(c.budgetTitle),
          c.title,
          c.applicant || null,
          dash(c.instructionDate),
          dash(c.transferDate),
          eur(c.approvedAmount),
          eur(c.actualAmount),
        ],
      });
  }
  rows.push({
    cells: ["", "", "Summe", "", "", "", eur(totApproved), eur(totActual)],
    style: "total",
  });

  return {
    title: "Anträge nach Haushaltstitel",
    columns: [
      { header: "Antragsnr.", width: 1.9 },
      HT,
      { header: "Titel", width: 3.2 },
      { header: "Antragsteller", width: 2.4 },
      { header: "Anweisung", width: 1.4, date: "date" },
      { header: "Überweisung", width: 1.4, date: "date" },
      { header: data.cardRows.some(c=>c.breakdown)?"Noch offen (maximal) (€)":"Genehmigt (€)", width: 1.6, money: true },
      { header: data.cardRows.some(c=>c.breakdown)?"Gezahlt (€)":"Getätigt (€)", width: 1.6, money: true },
    ],
    rows,
  };
}

// View 4b: Anträge — flache Liste, sortiert nach Antragsnummer (leere ans Ende).
function antraegeByNumberTable(data: FinanceData): Table {
  const sorted = [...data.cardRows.flatMap(c=>c.breakdown?c.breakdown.map(row=>({...c,budgetTitle:row.title,approvedAmount:row.outstanding,actualAmount:row.paid})): [c])].sort((a, b) => {
    const an = (a.number ?? "").trim();
    const bn = (b.number ?? "").trim();
    if (!an || !bn) return an === bn ? 0 : an ? -1 : 1; // leere Nummern ans Ende
    return an.localeCompare(bn, "de", { numeric: true });
  });

  const rows: Row[] = [];
  let totApproved = 0;
  let totActual = 0;
  for (const c of sorted) {
    totApproved += c.approvedAmount ?? 0;
    totActual += c.actualAmount ?? 0;
    rows.push({
      cells: [
        c.number ?? null,
        dash(c.budgetTitle),
        c.title,
        c.applicant || null,
        dash(c.instructionDate),
        dash(c.transferDate),
        eur(c.approvedAmount),
        eur(c.actualAmount),
      ],
    });
  }
  rows.push({
    cells: ["", "", "Summe", "", "", "", eur(totApproved), eur(totActual)],
    style: "total",
  });

  return {
    title: "Anträge nach Antragsnummer",
    columns: [
      { header: "Antragsnr.", width: 1.9 },
      HT,
      { header: "Titel", width: 3.2 },
      { header: "Antragsteller", width: 2.4 },
      { header: "Anweisung", width: 1.4, date: "date" },
      { header: "Überweisung", width: 1.4, date: "date" },
      { header: data.cardRows.some(c=>c.breakdown)?"Noch offen (maximal) (€)":"Genehmigt (€)", width: 1.6, money: true },
      { header: data.cardRows.some(c=>c.breakdown)?"Gezahlt (€)":"Getätigt (€)", width: 1.6, money: true },
    ],
    rows,
  };
}

/** Baut die Export-Tabelle für eine Finanz-View im offiziellen Layout. */
// Einnahmen: je Einnahmetitel Ansatz, eingegangen (im Kassenbuch gebucht) und noch offen;
// darunter der Kontostand aus Anfangsbestand, Einnahmen und Ausgaben.
function incomeTable(data: FinanceData): Table {
  const income = data.income;
  const columns = [HT, { header: "Bezeichnung", width: 4 }, { header: "Geplant (€)", money: true }, { header: "Eingegangen (€)", money: true }, { header: "Noch offen (€)", money: true }];
  if (!income) return { title: "Einnahmen", columns, rows: [], notes: ["Kein Kassenbuch verknüpft oder lesbar: Es liegen keine gebuchten Einnahmen vor."] };
  const rows: Row[] = [];
  for (const top of income.view.rows) {
    rows.push({ cells: [top.haushaltstitel, top.title || "(ohne Bezeichnung)", eur(top.planned), eur(top.spent), top.planned == null ? null : eur(top.planned - top.spent)], style: "top" });
    for (const k of top.children) rows.push({ cells: ["", IND + davonText(k.title, k.haushaltstitel), eur(k.planned), k.ownSpending ? eur(k.spent) : null, null], style: "sub" });
  }
  for (const row of income.view.unmatched) rows.push({ cells: [row.title, "Kein zugeordneter Einnahmetitel im Haushaltsplan", null, eur(row.spent), null] });
  const planned = income.view.rows.reduce((sum, row) => sum + (row.planned ?? 0), 0);
  const received = income.view.spentTotal + income.view.unmatched.reduce((sum, row) => sum + row.spent, 0);
  rows.push({ cells: ["", "Einnahmen gesamt", eur(planned), eur(received), eur(planned - received)], style: "total" });
  const notes = [
    "Eingegangen = im Kassenbuch gebuchte Einnahmen. Für Einnahmen gibt es keine Einplanung und deshalb keine Prognose.",
    income.openingBalance == null ? "Anfangsbestand: nicht festgelegt." : `Anfangsbestand (Übertrag aus dem Vorjahr, keine Buchung): ${formatCents(income.openingBalance)}${income.openingBalanceTitle ? `, zugerechnet zu Einnahmetitel ${income.openingBalanceTitle}` : ""}.`,
    `Kontostand (Anfangsbestand + gebuchte Einnahmen − tatsächliche Ausgaben): ${formatCents(income.balance)}. Voraussichtlich nach allen offenen Einplanungen: ${formatCents(income.forecastBalance)}.`,
  ];
  return { title: "Einnahmen", columns, rows, notes };
}

export function buildFinanceTable(view: string, data: FinanceData): Table {
  switch (view) {
    case "income":
      return incomeTable(data);
    case "live":
      return expenseTable("Live-Ausgaben", data.live);
    case "actual":
      return expenseTable("Tatsächliche Ausgaben", data.actual);
    case "antraege":
      return antraegeTable(data);
    case "antraege_nr":
      return antraegeByNumberTable(data);
    default:
      return planTable(data);
  }
}
