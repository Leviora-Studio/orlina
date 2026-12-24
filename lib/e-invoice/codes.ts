// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Deutsche Bezeichnungen der gängigen Schlüssel; unbekannte Schlüssel bleiben unverändert sichtbar. */
const TYPES: Record<string, string> = { "326": "Teilrechnung", "380": "Rechnung", "381": "Gutschrift", "383": "Belastungsanzeige", "384": "Rechnungskorrektur", "386": "Vorauszahlungsrechnung", "389": "Selbst ausgestellte Rechnung (Gutschriftverfahren)", "393": "Factoring-Rechnung", "396": "Factoring-Gutschrift", "751": "Rechnung zu Buchungszwecken", "875": "Abschlagsrechnung (Bauleistung)", "876": "Teilschlussrechnung (Bauleistung)", "877": "Schlussrechnung (Bauleistung)" };
const PAYMENT: Record<string, string> = { "1": "Nicht festgelegt", "10": "Barzahlung", "20": "Scheck", "30": "Überweisung", "31": "Lastschrift (Belastung)", "42": "Zahlung auf Bankkonto", "48": "Kartenzahlung", "49": "Lastschrift", "54": "Kreditkarte", "55": "Debitkarte", "57": "Dauerauftrag", "58": "SEPA-Überweisung", "59": "SEPA-Lastschrift", "68": "Online-Zahlungsdienst", "97": "Verrechnung zwischen Partnern", ZZZ: "Vereinbarte Zahlungsart" };
const VAT: Record<string, string> = { S: "Umsatzsteuer", Z: "Nullsatz", E: "Steuerbefreit", AE: "Steuerschuld beim Leistungsempfänger", K: "Innergemeinschaftliche Lieferung", G: "Ausfuhr, steuerfrei", O: "Nicht steuerbar", L: "Kanarische Inseln (IGIC)", M: "Ceuta und Melilla (IPSI)", B: "Umgekehrte Steuerschuld (Italien)" };
const UNITS: Record<string, string> = { C62: "Stück", H87: "Stück", EA: "Stück", XPP: "Stück", NAR: "Stück", PCE: "Stück", ANN: "Jahr", MON: "Monat", WEE: "Woche", DAY: "Tag", HUR: "Std.", MIN: "Min.", SEC: "Sek.", KGM: "kg", GRM: "g", TNE: "t", LTR: "l", MLT: "ml", MTR: "m", CMT: "cm", MMT: "mm", KMT: "km", KTM: "km", MTK: "m²", MTQ: "m³", KWH: "kWh", MWH: "MWh", LS: "pauschal", SET: "Set", NPR: "Paar", PR: "Paar", DZN: "Dutzend", P1: "%", XPK: "Packung", XPA: "Packung", XBX: "Karton", XCT: "Karton", XBO: "Flasche", XBG: "Beutel", XRO: "Rolle", XPX: "Palette", XCS: "Kasten", XCR: "Kiste", E48: "Leistungseinheit", "4L": "MB", E34: "GB", IE: "Person", TNO: "Zehnerpack", CEN: "100 Stück", MIL: "1.000 Stück" };
const NOTES: Record<string, string> = { AAC: "Zusatzbedingungen", AAI: "Allgemeine Angaben", AAJ: "Zusätzliche Bedingungen", AAK: "Preisbedingungen", ABL: "Rechtliche Angaben", ADU: "Hinweis", CUS: "Zollangaben", PMD: "Zahlungsinformation", PMT: "Zahlungshinweis", REG: "Regulatorische Angaben", SUR: "Anmerkungen des Verkäufers", TXD: "Steuerliche Angaben" };
const TAX_POINT: Record<string, string> = { "3": "Rechnungsdatum", "5": "Rechnungsdatum", "35": "Lieferdatum", "29": "Lieferdatum", "432": "Zahlungsdatum", "72": "Zahlungsdatum" };

const named = (map: Record<string, string>) => (code: string) => (map[code.toUpperCase()] ? `${map[code.toUpperCase()]} (${code})` : code);
export const typeLabel = (code: string) => TYPES[code] ?? (code ? `Dokumentart ${code}` : "Rechnung");
export const paymentLabel = named(PAYMENT), vatLabel = named(VAT), taxPointLabel = named(TAX_POINT);
export const unitLabel = (code: string) => UNITS[code.toUpperCase()] ?? code;
/** UBL stellt den Schlüssel als „#AAI#“ vor den Text, CII führt ihn getrennt (BT-21). */
export function noteParts(code: string, text: string): { label: string; text: string } {
  const match = /^#([A-Z]{3})#([\s\S]*)$/.exec(text), key = code || match?.[1] || "";
  return { label: NOTES[key] ?? key, text: match ? match[2].trim() : text };
}
export function countryLabel(code: string): string {
  if (!/^[A-Z]{2}$/i.test(code)) return code;
  try { return new Intl.DisplayNames(["de"], { type: "region" }).of(code.toUpperCase()) ?? code; } catch { return code; }
}
