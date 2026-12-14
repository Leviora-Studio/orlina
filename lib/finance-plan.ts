// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Haushaltsplan-Modell: Ein Haushaltstitel (Position ohne parentId) hat
 * Titelnummer, Bezeichnung, Art und Ansatz. Seine Kinder sind „davon“-Positionen
 * (nur Bezeichnung + Betrag, keine eigene Titelnummer). Sobald mindestens eine
 * davon-Position einen Betrag hat, IST der Ansatz des Titels die Summe dieser
 * Beträge. Reine Funktionen, ohne DB-Zugriff (auch im Client nutzbar).
 */

import { MAX_AMOUNT_CENTS, parseEuroToCents } from "@/lib/money";
import type { financePlanItems } from "@/lib/db/schema";

export type PlanItem = typeof financePlanItems.$inferSelect;

type Amounted = { plannedAmount: number | null };

/** Summe der davon-Beträge oder null, wenn keine davon-Position einen Betrag hat. */
export function davonSum(children: readonly Amounted[]): number | null {
  let sum: number | null = null;
  for (const child of children) {
    if (child.plannedAmount == null) continue;
    sum = (sum ?? 0) + child.plannedAmount;
  }
  return sum;
}

/** Wirksamer Ansatz eines Titels: Summe der davon-Beträge, sonst der eingetragene Ansatz. */
export function effectivePlannedAmount(title: Amounted, children: readonly Amounted[]): number | null {
  return davonSum(children) ?? title.plannedAmount;
}

/** true, wenn der Ansatz des Titels aus seinen davon-Positionen folgt (nicht manuell editierbar). */
export function isSumOfDavon(children: readonly Amounted[]): boolean {
  return davonSum(children) != null;
}

/** Ein Ansatz, der sich als Summe ergibt, muss in die Spalte (int, max. 20 Mio. €) passen. */
export function davonSumWithinLimit(sum: number | null): boolean {
  return sum == null || Math.abs(sum) <= MAX_AMOUNT_CENTS;
}

/** Anzeige-Bezeichnung einer davon-Position. */
export function davonLabel(title: string): string {
  return `davon ${title.trim() || "(ohne Bezeichnung)"}`;
}

export type ExpenseLeaf = {
  id: number;
  /** Titelnummer; bei davon-Positionen nur eine bisherige (Alt-)Nummer, sonst leer. */
  haushaltstitel: string;
  title: string;
  planned: number | null;
  spent: number;
  /**
   * false = davon-Position ohne eigene Titelnummer: Sie hat keine eigenen
   * Ausgaben (diese laufen über die Titelnummer des Haushaltstitels).
   */
  ownSpending: boolean;
};
export type ExpenseRow = ExpenseLeaf & {
  children: ExpenseLeaf[];
  /** Restbetrag zum Jahresende (Cent) des Haushaltstitels, null = keiner festgelegt. */
  reserve: number | null;
};

export type ExpenseView = {
  rows: ExpenseRow[];
  unmatched: { title: string; spent: number }[];
  spentTotal: number; // dedupliziert (jeder Haushaltstitel einmal)
};

/**
 * Baut die Ausgaben-Zeilen je Haushaltstitel. Ausgaben werden der Titelnummer
 * zugeordnet; davon-Positionen haben keine eigene Nummer und damit keine eigenen
 * Ausgaben. Ausnahme: Altbestände, deren Unterpunkt noch eine eigene Nummer
 * trägt — deren Ausgaben zählen weiterhin (am Unterpunkt und im Titel), damit
 * keine Buchung ihre Zuordnung verliert. Der Ansatz eines Titels ist die Summe
 * seiner davon-Beträge, sobald mindestens einer gesetzt ist.
 */
export function buildRows(
  tops: PlanItem[],
  childrenOf: (id: number) => PlanItem[],
  spentByTitle: Map<string, number>,
): ExpenseView {
  const used = new Set<string>();
  const rows: ExpenseRow[] = tops.map((top) => {
    const children = childrenOf(top.id);
    const kids = children.map((k) => {
      const legacy = k.haushaltstitel.trim() ? k.haushaltstitel : "";
      if (legacy) used.add(legacy);
      return {
        id: k.id,
        haushaltstitel: legacy,
        title: k.title,
        planned: k.plannedAmount,
        spent: legacy ? (spentByTitle.get(legacy) ?? 0) : 0,
        ownSpending: !!legacy,
      };
    });
    if (top.haushaltstitel) used.add(top.haushaltstitel);
    // Summe über die DISTINCT Titelnummern im Teilbaum (jede nur einmal) —
    // sonst zählt eine an Titel UND altem Unterpunkt gleiche Nummer doppelt.
    const titles = new Set<string>();
    if (top.haushaltstitel) titles.add(top.haushaltstitel);
    for (const k of kids) if (k.haushaltstitel) titles.add(k.haushaltstitel);
    const total = [...titles].reduce((s, t) => s + (spentByTitle.get(t) ?? 0), 0);
    return {
      id: top.id,
      haushaltstitel: top.haushaltstitel,
      title: top.title,
      planned: effectivePlannedAmount(top, children),
      spent: total,
      ownSpending: true,
      children: kids,
      reserve: top.kind === "expense" ? (top.yearEndReserve ?? null) : null,
    };
  });
  // Gesamt-Ausgaben: jede genutzte Titelnummer GENAU EINMAL (auch wenn sie an
  // mehreren Positionen hängt) — sonst Doppelzählung in der Summe.
  const spentTotal = [...used].reduce(
    (s, t) => s + (spentByTitle.get(t) ?? 0),
    0,
  );
  const unmatched = [...spentByTitle.entries()]
    .filter(([t]) => t && !used.has(t))
    .map(([title, spent]) => ({ title, spent }));
  return { rows, unmatched, spentTotal };
}

// ---------------------------------------------------------------------------
// Restbetrag zum Jahresende
// ---------------------------------------------------------------------------

/** Größter zulässiger Restbetrag (wie alle Plan-Beträge: 20 Mio. €). */
export const MAX_YEAR_END_RESERVE_CENTS = MAX_AMOUNT_CENTS;

/** Nur Ausgaben-Haushaltstitel (keine davon-Positionen, keine Einnahmen) tragen einen Restbetrag. */
export function canCarryYearEndReserve(item: { parentId: number | null; kind: "income" | "expense" }): boolean {
  return item.parentId == null && item.kind === "expense";
}

/**
 * Frei verfügbar = Ansatz − Ausgaben − Restbetrag zum Jahresende. null, wenn der
 * Titel weder Ansatz noch Restbetrag hat (dann gibt es nichts zu verteilen).
 */
export function freeAmount(planned: number | null, spent: number, reserve: number | null): number | null {
  if (planned == null && reserve == null) return null;
  return (planned ?? 0) - spent - (reserve ?? 0);
}

/**
 * Um wie viel der Restbetrag zum Jahresende unterschritten ist (Cent, > 0), sonst 0.
 * Unterschritten heißt: Die Ausgaben greifen den Restbetrag an (frei verfügbar < 0).
 */
export function reserveShortfall(row: { planned: number | null; spent: number; reserve: number | null }): number {
  if (row.reserve == null || row.reserve <= 0) return 0;
  const free = freeAmount(row.planned, row.spent, row.reserve) ?? 0;
  return free < 0 ? -free : 0;
}

export type ReserveWarning = { id: number; haushaltstitel: string; title: string; reserve: number; free: number; shortfall: number };

export type ExpenseSummary = {
  plannedTotal: number;
  /** Inklusive Ausgaben ohne Plan-Zuordnung, jede Titelnummer einmal. */
  spentTotal: number;
  /** Ansatz − Ausgaben. */
  restTotal: number;
  /** Summe aller Restbeträge zum Jahresende. */
  reserveTotal: number;
  /** Ansatz − Ausgaben − Restbeträge. */
  freeTotal: number;
  /** true, sobald mindestens ein Haushaltstitel einen Restbetrag hat (Spalten werden angezeigt). */
  hasReserve: boolean;
  /** Haushaltstitel, deren Restbetrag durch die Ausgaben unterschritten wird. */
  atRisk: ReserveWarning[];
};

/** Kennzahlen einer Ausgaben-Ansicht (Live / Tatsächlich / Kassenbuch-Report). */
export function summarizeExpenses(view: ExpenseView): ExpenseSummary {
  const plannedTotal = view.rows.reduce((s, r) => s + (r.planned ?? 0), 0);
  const spentTotal = view.spentTotal + view.unmatched.reduce((s, u) => s + u.spent, 0);
  const reserveTotal = view.rows.reduce((s, r) => s + (r.reserve ?? 0), 0);
  const atRisk: ReserveWarning[] = [];
  for (const r of view.rows) {
    const shortfall = reserveShortfall(r);
    if (shortfall > 0) atRisk.push({ id: r.id, haushaltstitel: r.haushaltstitel, title: r.title, reserve: r.reserve!, free: -shortfall, shortfall });
  }
  return {
    plannedTotal,
    spentTotal,
    restTotal: plannedTotal - spentTotal,
    reserveTotal,
    freeTotal: plannedTotal - spentTotal - reserveTotal,
    hasReserve: view.rows.some((r) => r.reserve != null),
    atRisk,
  };
}

/** Anzeigename eines Haushaltstitels in Hinweisen („1200 Kultur“). */
export function planTitleLabel(row: { haushaltstitel: string; title: string }): string {
  const name = row.title.trim() || "(ohne Bezeichnung)";
  return row.haushaltstitel.trim() ? `${row.haushaltstitel.trim()} ${name}` : name;
}

const MAX_ID = 2_147_483_647;
const validId = (v: number) => Number.isSafeInteger(v) && v >= 1 && v <= MAX_ID;

/**
 * Eingabe „Restbetrag festlegen“ prüfen: Haushaltstitel (`itemId`) und Betrag
 * (`amount`, Pflicht, 0 … 20 Mio. €). `previousItemId` = bisheriger Titel der Zeile.
 */
export function parseYearEndReserveInput(
  formData: FormData,
  previousItemId: number | null,
): { itemId: number; amount: number; previous: number | null } | { error: string } {
  const itemId = Number(formData.get("itemId"));
  if (!validId(itemId)) return { error: "Bitte einen Ausgaben-Haushaltstitel auswählen." };
  if (previousItemId != null && !validId(previousItemId)) return { error: "Ungültiger Haushaltstitel." };
  const raw = String(formData.get("amount") ?? "").trim();
  if (!raw) return { error: "Bitte einen Betrag eingeben (0,00 € ist möglich)." };
  const amount = parseEuroToCents(raw);
  if (amount == null || amount > MAX_YEAR_END_RESERVE_CENTS) return { error: "Betrag ungültig oder zu groß (max. 20.000.000,00 €)." };
  return { itemId, amount, previous: previousItemId };
}

type ReserveSource = Amounted & { id: number; parentId: number | null; kind: "income" | "expense"; haushaltstitel: string; title: string; yearEndReserve: number | null };

/** Ausgaben-Haushaltstitel für den Restbetrag-Editor (wirksamer Ansatz, festgelegter Restbetrag). */
export function reserveTitles<T extends ReserveSource>(
  tops: readonly T[],
  childrenOf: (id: number) => readonly Amounted[],
): { id: number; label: string; planned: number | null; reserve: number | null }[] {
  return tops
    .filter(canCarryYearEndReserve)
    .map((t) => ({ id: t.id, label: planTitleLabel(t), planned: effectivePlannedAmount(t, childrenOf(t.id)), reserve: t.yearEndReserve }));
}
