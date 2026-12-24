// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Kurzfassung einer E-Rechnung: Diese Angaben werden am Beleg gespeichert, im
 * Beleg angezeigt und beim Buchen auf Wunsch übernommen. Browser-tauglich (keine
 * Server-Importe); die Werte stammen immer aus der XML-Datei.
 */
import { validIban } from "@/lib/cashbook/validation";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { findGroup, valueOf, valuesOf, type ParsedInvoice } from "./parse";
import { cutText } from "./xml";

export type InvoiceAccount = { iban: string; holder: string; bic: string };
export type InvoiceSummary = {
  version: 1;
  /** true: ZUGFeRD/Factur-X, die XML-Datei steckt im hochgeladenen PDF. */
  embedded: boolean;
  /** Anzeigename des Formats, z. B. „XRechnung“ oder „ZUGFeRD (EN 16931)“. */
  format: string;
  number: string;
  issueDate: string;
  dueDate: string;
  typeCode: string;
  /** Gutschrift/Rechnungskorrektur: Der Betrag ist kein zu zahlender Rechnungsbetrag. */
  credit: boolean;
  seller: string;
  sellerTaxId: string;
  buyer: string;
  payee: string;
  accounts: InvoiceAccount[];
  /** Lastschrift, Karte o. Ä.: Es ist keine Überweisung auszulösen. */
  directDebit: boolean;
  currency: string;
  /** Rechnungsbetrag brutto (BT-112) und noch zu zahlen (BT-115) in Cent; null = fehlt oder nicht darstellbar. */
  totalCents: number | null;
  dueCents: number | null;
  remittance: string;
  buyerReference: string;
  warnings: string[];
};

const CREDIT_CODES = new Set(["81", "83", "261", "262", "296", "308", "381", "396", "420", "458", "532"]);
const PULL_CODES = new Set(["48", "49", "54", "55", "59"]), TRANSFER_CODES = new Set(["30", "31", "42", "57", "58"]);

/** Dezimaltext der Rechnung → Cent, ohne Gleitkommarechnung und ohne stilles Runden. */
export function decimalToCents(value: string): number | null {
  const match = /^([+-]?)(\d{1,12})(?:\.(\d*))?$/.exec(value.trim());
  if (!match || /[1-9]/.test((match[3] ?? "").slice(2))) return null;
  const cents = Number(match[2]) * 100 + Number((match[3] ?? "").slice(0, 2).padEnd(2, "0"));
  return cents > MAX_AMOUNT_CENTS ? null : match[1] === "-" && cents ? -cents : cents;
}
const isoDate = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "");
const line = (value: string, max = 200) => cutText(value.replace(/\s+/g, " ").trim(), max);

/** Profil aus der Spezifikationskennung (BT-24). `complete=false`: keine vollständige Rechnung im Sinne des Gesetzes. */
export function invoiceProfile(specification: string, embedded: boolean): { format: string; complete: boolean } {
  const id = specification.toLowerCase();
  if (id.includes("xrechnung")) return { format: `XRechnung${id.includes("extension") ? " (Extension)" : ""}${embedded ? " im ZUGFeRD-PDF" : ""}`, complete: true };
  const profile = /factur-x|zugferd/.test(id) ? (id.includes("minimum") ? "MINIMUM" : id.includes("basicwl") || id.includes("basic-wl") ? "BASIC WL" : id.includes("extended") ? "EXTENDED" : id.includes("basic") ? "BASIC" : "EN 16931") : null;
  const complete = profile !== "MINIMUM" && profile !== "BASIC WL";
  if (embedded || profile) return { format: `ZUGFeRD (${profile ?? "EN 16931"})`, complete };
  return { format: "E-Rechnung (EN 16931)", complete: true };
}

export function summarizeInvoice(invoice: ParsedInvoice, embedded: boolean): InvoiceSummary {
  const { root } = invoice, seller = findGroup(root, "BG-4"), buyer = findGroup(root, "BG-7"), payee = findGroup(root, "BG-10"), payment = findGroup(root, "BG-16"), totals = findGroup(root, "BG-22");
  const { format, complete } = invoiceProfile(valueOf(findGroup(root, "BG-2"), "BT-24"), embedded);
  const sellerName = line(valueOf(seller, "BT-27") || valueOf(seller, "BT-28")), payeeName = line(valueOf(payee, "BT-59"));
  const accounts = (payment?.groups ?? []).filter((group) => group.id === "BG-17" && valueOf(group, "BT-84")).slice(0, 10)
    .map((group): InvoiceAccount => ({ iban: cutText(valueOf(group, "BT-84").replace(/\s+/g, "").toUpperCase(), 42), holder: line(valueOf(group, "BT-85")) || payeeName || sellerName, bic: cutText(valueOf(group, "BT-86").replace(/\s+/g, "").toUpperCase(), 20) }));
  const typeCode = cutText(valueOf(root, "BT-3"), 10), currency = cutText(valueOf(root, "BT-5").toUpperCase(), 3);
  const means = valuesOf(payment, "BT-81").map((code) => code.value);
  const amounts = Object.fromEntries((["BT-112", "BT-113", "BT-114", "BT-115"] as const).map((id) => [id, decimalToCents(valueOf(totals, id))]));
  const summary: InvoiceSummary = {
    version: 1, embedded, format, typeCode, currency, accounts,
    number: line(valueOf(root, "BT-1")), issueDate: isoDate(valueOf(root, "BT-2")), dueDate: isoDate(valueOf(root, "BT-9")),
    credit: invoice.creditNote || CREDIT_CODES.has(typeCode),
    seller: sellerName, sellerTaxId: line(valueOf(seller, "BT-31") || valueOf(seller, "BT-32"), 60), buyer: line(valueOf(buyer, "BT-44") || valueOf(buyer, "BT-45")), payee: payeeName,
    // Manche Rechnungen mit Lastschrift nennen trotzdem ein Konto; maßgeblich ist die Zahlungsart, sofern keine Überweisung mit angeboten wird.
    directDebit: means.some((code) => PULL_CODES.has(code)) ? !means.some((code) => TRANSFER_CODES.has(code)) : !accounts.length && !!payment?.groups.some((group) => group.id === "BG-18" || group.id === "BG-19"),
    totalCents: amounts["BT-112"], dueCents: amounts["BT-115"],
    remittance: line(valueOf(payment, "BT-83")), buyerReference: line(valueOf(root, "BT-10")), warnings: [],
  };
  const missing = [["Rechnungsnummer", summary.number], ["Rechnungsdatum", summary.issueDate], ["Rechnungssteller", summary.seller], ["Rechnungsempfänger", summary.buyer], ["Währung", summary.currency], ["zu zahlender Betrag", valueOf(totals, "BT-115")]].filter(([, value]) => !value).map(([label]) => label);
  if (!complete) summary.warnings.push("Das ZUGFeRD-Profil enthält nur Eckdaten und gilt nicht als vollständige E-Rechnung.");
  if (missing.length) summary.warnings.push(`In der Rechnung fehlt: ${missing.join(", ")}.`);
  if (complete && !root.groups.some((group) => group.id === "BG-25")) summary.warnings.push("Die Rechnung enthält keine einzelnen Positionen.");
  if (valueOf(totals, "BT-115") && summary.dueCents == null) summary.warnings.push("Der zu zahlende Betrag lässt sich nicht eindeutig als Betrag mit zwei Nachkommastellen lesen.");
  if (amounts["BT-112"] != null && amounts["BT-115"] != null && !findGroup(root, "BG-DEX-09") && amounts["BT-112"] - (amounts["BT-113"] ?? 0) + (amounts["BT-114"] ?? 0) !== amounts["BT-115"]) summary.warnings.push("Der zu zahlende Betrag passt rechnerisch nicht zur Rechnungssumme abzüglich bereits gezahlter Beträge.");
  if (accounts.some((account) => /^[A-Z]{2}\d{2}/.test(account.iban) && !validIban(account.iban))) summary.warnings.push("Eine angegebene IBAN ist ungültig.");
  if (summary.currency && summary.currency !== "EUR") summary.warnings.push(`Die Rechnung ist in ${summary.currency} ausgestellt, nicht in Euro.`);
  if (summary.credit) summary.warnings.push("Das Dokument ist eine Gutschrift oder Rechnungskorrektur, keine gewöhnliche Rechnung.");
  return summary;
}

/** Vergleichsschlüssel für „dieselbe Rechnung wurde schon hochgeladen“: Rechnungssteller + Rechnungsnummer. */
export function invoiceKey(summary: InvoiceSummary): string | null {
  const normalized = (value: string) => value.normalize("NFKC").toLocaleLowerCase("de-DE").replace(/[^\p{L}\p{N}]+/gu, "");
  const seller = normalized(summary.sellerTaxId || summary.seller), number = normalized(summary.number);
  return seller && number ? `${seller}|${number}`.slice(0, 300) : null;
}

/** Gespeicherte Kurzfassung (JSONB) wieder einlesen; unbekannte Stände werden ignoriert. */
export function asInvoiceSummary(value: unknown): InvoiceSummary | null {
  const summary = value as InvoiceSummary | null;
  return summary && typeof summary === "object" && summary.version === 1 && Array.isArray(summary.accounts) && Array.isArray(summary.warnings) ? summary : null;
}
