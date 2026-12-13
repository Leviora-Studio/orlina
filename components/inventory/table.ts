// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Gemeinsame Tabellen-Klassen der Inventar-Ansichten (DESIGN.md §6.6):
// Card mit horizontalem Scrollen, ruhiger Kopf, klare Zeilentrennung,
// rechtsbündige Beträge mit tabellarischen Ziffern.

export const tableCard = "card overflow-hidden p-0";
export const tableScroll = "overflow-x-auto";
export const tableEl = "w-full border-separate border-spacing-0 text-left text-sm [&>tbody>tr:last-child>td]:border-b-0";
export const theadRow = "bg-sunken";
export const th = "h-10 whitespace-nowrap border-b px-4 text-left text-xs font-medium text-secondary";
export const thRight = `${th} text-right`;
export const td = "border-b border-subtle px-4 py-2.5 align-middle";
export const tdRight = `${td} whitespace-nowrap text-right tabular-nums`;
export const tdMuted = `${td} text-secondary`;
export const tdId = `${td} whitespace-nowrap text-small tabular-nums text-secondary`;
export const rowLink = "group cursor-pointer text-primary transition-colors duration-fast hover:bg-surface-hover has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-brand-500";
export const tfootRow = "bg-sunken font-semibold";
export const empty = "text-disabled";

const EURO = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });

/** Cent-Betrag als „1.234,56 €" (leer → „—"). Formatter einmalig je Modul. */
export function formatEuro(cents: number | null | undefined): string {
  return cents == null ? "—" : EURO.format(cents / 100);
}

/** ISO-Datum (YYYY-MM-DD) deutsch (leer → „—"). */
export function formatIsoDate(s: string | null | undefined): string {
  if (!s) return "—";
  const [y, m, d] = s.slice(0, 10).split("-");
  return d ? `${d}.${m}.${y}` : s;
}
