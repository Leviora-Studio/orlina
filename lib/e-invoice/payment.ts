// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Vorschlag aus E-Rechnungen für eine Kassenbuchzahlung (browser-tauglich, füllt nur Eingabefelder). */
import { validIban } from "@/lib/cashbook/validation";
import { formatCents, MAX_AMOUNT_CENTS } from "@/lib/money";
import { invoiceKey, type InvoiceSummary } from "./summary";

export type InvoicePayment = {
  /** Überweisung an den Rechnungssteller; null mit Begründung in `reason`, wenn das nicht möglich ist. */
  transfer: { amount: number; holder: string; iban: string; bic: string; purpose: string } | null;
  reason: string;
  /** Summe der Rechnungsbeträge, z. B. für eine Erstattung an die antragstellende Person. */
  total: number | null;
  notes: string[];
};

const sum = (values: (number | null)[]) => {
  const total = values.reduce<number | null>((all, value) => (all == null || value == null ? null : all + value), 0);
  return total != null && total > 0 && total <= MAX_AMOUNT_CENTS ? total : null;
};

export function invoicePayment(invoices: readonly InvoiceSummary[]): InvoicePayment | null {
  if (!invoices.length) return null;
  const notes: string[] = [], keys = invoices.flatMap((invoice) => invoiceKey(invoice) ?? []);
  if (new Set(keys).size < keys.length) return { transfer: null, reason: "Dieselbe Rechnung ist mehrfach ausgewählt. Bitte nur eine davon auswählen, damit sie nicht doppelt bezahlt wird.", total: null, notes };
  const euro = invoices.every((invoice) => invoice.currency === "EUR"), credit = invoices.some((invoice) => invoice.credit);
  const total = euro && !credit ? sum(invoices.map((invoice) => invoice.totalCents ?? invoice.dueCents)) : null;
  const result = (reason: string): InvoicePayment => ({ transfer: null, reason, total, notes });
  if (!euro) return result("Die Rechnung ist nicht in Euro ausgestellt. Bitte die Angaben selbst eintragen.");
  if (credit) return result("Eine Gutschrift oder Rechnungskorrektur ist dabei. Bitte die Angaben selbst eintragen.");
  if (invoices.some((invoice) => invoice.directDebit)) return result("Laut Rechnung wird der Betrag abgebucht oder per Karte bzw. Zahlungsdienst gezahlt.");
  if (invoices.some((invoice) => invoice.dueCents === 0)) return result("Laut Rechnung ist nichts mehr zu zahlen.");
  const amount = sum(invoices.map((invoice) => invoice.dueCents));
  if (amount == null) return result("Der zu zahlende Betrag lässt sich nicht eindeutig aus der Rechnung lesen.");
  const accounts = invoices.map((invoice) => invoice.accounts.find((account) => validIban(account.iban)));
  if (accounts.some((account) => !account)) return result("Die Rechnung enthält keine gültige IBAN.");
  const [first] = accounts;
  if (accounts.some((account) => account!.iban !== first!.iban)) return result("Die ausgewählten Rechnungen nennen verschiedene Konten. Bitte je Konto einen eigenen Vorgang anlegen.");
  if (invoices.some((invoice) => invoice.accounts.length > 1)) notes.push("Die Rechnung nennt mehrere Konten; übernommen wird das erste gültige.");
  // Bei ZUGFeRD kann das sichtbare PDF etwas anderes sagen als die maschinenlesbaren Daten (auch in betrügerischer Absicht).
  if (invoices.some((invoice) => invoice.embedded)) notes.push("Die Angaben stammen aus den eingebetteten Rechnungsdaten. Bitte Betrag und IBAN mit dem sichtbaren PDF vergleichen.");
  if (total != null && total !== amount) notes.push(`Zu zahlen sind noch ${formatCents(amount)} von insgesamt ${formatCents(total)}.`);
  return { transfer: { amount, holder: first!.holder, iban: first!.iban, bic: first!.bic, purpose: [...new Set(invoices.map((invoice) => invoice.remittance || invoice.number).filter(Boolean))].join(", ").slice(0, 1000) }, reason: "", total, notes };
}
