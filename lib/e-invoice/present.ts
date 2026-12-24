// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Aufbereitung für die lesbare Fassung. Jedes gelesene Feld wird genau einmal
 * „verbraucht“; was keinen festen Platz hat, landet samt Bezeichnung unter
 * „Weitere Angaben“. So fehlt in der lesbaren Fassung nie ein Feld der Rechnung.
 */
import { countryLabel, noteParts, paymentLabel, taxPointLabel, typeLabel, unitLabel, vatLabel } from "./codes";
import { findGroup, groupsOf, type InvoiceGroup, type InvoiceValue, type ParsedInvoice } from "./parse";
import type { InvoiceSummary } from "./summary";
import { cutText } from "./xml";

const LABELS: Record<string, string> = {
  "BT-1": "Rechnungsnummer", "BT-2": "Rechnungsdatum", "BT-3": "Dokumentart", "BT-5": "Währung", "BT-6": "Währung der Steuerbuchung", "BT-7": "Steuerdatum", "BT-8": "Steuerdatum richtet sich nach", "BT-9": "Fällig am", "BT-10": "Käuferreferenz / Leitweg-ID", "BT-11": "Projekt", "BT-12": "Vertrag", "BT-13": "Bestellnummer", "BT-14": "Auftragsnummer", "BT-15": "Wareneingang", "BT-16": "Lieferschein", "BT-17": "Vergabe / Los", "BT-18": "Abgerechnetes Objekt", "BT-19": "Buchungsreferenz des Käufers", "BT-20": "Zahlungsbedingungen", "BT-21": "Art des Hinweises", "BT-22": "Hinweis", "BT-23": "Geschäftsprozess", "BT-24": "Spezifikation", "BT-25": "Frühere Rechnung", "BT-26": "Datum der früheren Rechnung",
  "BT-27": "Name", "BT-28": "Handelsname", "BT-29": "Kennung", "BT-30": "Registernummer", "BT-31": "USt-IdNr.", "BT-32": "Steuernummer", "BT-33": "Rechtliche Angaben", "BT-34": "Elektronische Adresse", "BT-39": "Region", "BT-41": "Ansprechperson", "BT-42": "Telefon", "BT-43": "E-Mail",
  "BT-44": "Name", "BT-45": "Handelsname", "BT-46": "Kennung", "BT-47": "Registernummer", "BT-48": "USt-IdNr.", "BT-49": "Elektronische Adresse", "BT-54": "Region", "BT-56": "Ansprechperson", "BT-57": "Telefon", "BT-58": "E-Mail",
  "BT-59": "Name", "BT-60": "Kennung", "BT-61": "Registernummer", "BT-62": "Name", "BT-63": "USt-IdNr.", "BT-68": "Region", "BT-70": "Empfänger", "BT-71": "Kennung des Lieferorts", "BT-72": "Lieferdatum", "BT-73": "Abrechnungszeitraum von", "BT-74": "Abrechnungszeitraum bis", "BT-79": "Region",
  "BT-81": "Zahlungsart", "BT-82": "Zahlungsart (Text)", "BT-83": "Verwendungszweck", "BT-84": "IBAN / Konto", "BT-85": "Kontoinhaber", "BT-86": "BIC", "BT-87": "Kartennummer (gekürzt)", "BT-88": "Karteninhaber", "BT-89": "Mandatsreferenz", "BT-90": "Gläubiger-ID", "BT-91": "Belastetes Konto",
  "BT-106": "Summe der Positionen (netto)", "BT-107": "Summe der Nachlässe", "BT-108": "Summe der Zuschläge", "BT-109": "Gesamtbetrag netto", "BT-110": "Umsatzsteuer", "BT-111": "Umsatzsteuer in Buchungswährung", "BT-112": "Gesamtbetrag brutto", "BT-113": "Bereits gezahlt", "BT-114": "Rundung", "BT-115": "Zu zahlen",
  "BT-122": "Kennung", "BT-123": "Beschreibung", "BT-124": "Adresse",
  "BT-126": "Position", "BT-127": "Hinweis", "BT-128": "Objekt", "BT-132": "Bestellposition", "BT-133": "Buchungsreferenz", "BT-147": "Preisnachlass", "BT-148": "Listenpreis", "BT-155": "Artikelnummer", "BT-156": "Artikelnummer des Käufers", "BT-157": "Standardnummer (z. B. GTIN)", "BT-158": "Klassifizierung", "BT-159": "Herkunftsland",
  "BT-DEX-001": "Art der Fremdzahlung", "BT-DEX-002": "Betrag der Fremdzahlung", "BT-DEX-003": "Beschreibung der Fremdzahlung",
};
/** Einreihung übrig gebliebener Felder unter „Weitere Angaben“. */
const GROUP_LABELS: Record<string, string> = { "BG-3": "Bezug", "BG-4": "Rechnungssteller", "BG-5": "Rechnungssteller", "BG-6": "Rechnungssteller", "BG-7": "Rechnungsempfänger", "BG-8": "Rechnungsempfänger", "BG-9": "Rechnungsempfänger", "BG-25": "Position", "BG-DEX-01": "Position" };

export type Row = { label: string; value: string };
export type InvoiceLine = { depth: number; position: string; name: string; details: string[]; quantity: string; price: string; vat: string; net: string };
export type InvoiceFile = { name: string; description: string; mime: string; base64: string; url: string };
export type InvoiceView = {
  title: string; format: string; warnings: string[]; info: Row[]; seller: Row[]; buyer: Row[]; parties: { title: string; rows: Row[] }[];
  lines: InvoiceLine[]; totals: (Row & { strong?: boolean })[]; vat: { category: string; rate: string; base: string; tax: string; note: string }[];
  payment: Row[]; notes: Row[]; references: Row[]; files: InvoiceFile[]; extras: Row[];
};

/** Dezimaltext in deutscher Schreibweise; alle Nachkommastellen bleiben, nur bedeutungslose Nullen entfallen. */
export function decimalDe(value: string, minimum = 0): string {
  // Überlange „Zahlen“ (kein echter Betrag) unverändert lassen: Das Gruppieren wäre sonst beliebig teuer.
  const match = value.length <= 60 ? /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(value.trim()) : null;
  if (!match) return value;
  const fraction = (match[3] ?? "").replace(/0+$/, "").padEnd(minimum, "0"), whole = match[2].replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+$)/g, ".");
  return `${match[1] === "-" && /[1-9]/.test(value) ? "−" : ""}${whole}${fraction ? `,${fraction}` : ""}`;
}
export const dateDe = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join(".") : value);

export function presentInvoice(invoice: ParsedInvoice, summary: InvoiceSummary): InvoiceView {
  const { root } = invoice, used = new Set<InvoiceValue>(), currency = summary.currency;
  const all = (group: InvoiceGroup | undefined, id: string): InvoiceValue[] => { const values = group?.fields[id] ?? []; for (const value of values) used.add(value); return values; };
  const text = (group: InvoiceGroup | undefined, id: string) => all(group, id).map((value) => value.value).join(", ");
  const symbol = (code: string) => (code === "EUR" ? "€" : code);
  const money = (group: InvoiceGroup | undefined, id: string) => all(group, id).map((value) => `${decimalDe(value.value, 2)} ${symbol(value.currency || currency)}`.trim()).join(", ");
  const percent = (value: string) => (value ? `${decimalDe(value)} %` : "");
  const rows = (group: InvoiceGroup | undefined, ids: string[], format: (value: string) => string = (value) => value): Row[] => ids.flatMap((id) => all(group, id).map((value) => ({ label: LABELS[id] ?? id, value: `${format(value.value)}${["BT-29", "BT-30", "BT-46", "BT-47", "BT-60", "BT-61", "BT-71", "BT-157", "BT-158"].includes(id) && value.scheme ? ` (Schema ${value.scheme})` : ""}` })));
  const address = (group: InvoiceGroup | undefined, [one, two, three, zip, city, region, country]: string[]): Row[] => {
    if (!group) return [];
    const parts = [text(group, one), text(group, two), text(group, three), [text(group, zip), text(group, city)].filter(Boolean).join(" "), text(group, region), countryLabel(text(group, country))].filter(Boolean);
    return parts.length ? [{ label: "Anschrift", value: parts.join("\n") }] : [];
  };
  const allowance = (group: InvoiceGroup, label: string, [amount, base, rate, reason, code, category, vatRate]: string[]) => {
    const share = percent(text(group, rate)), of = money(group, base), why = text(group, reason), key = text(group, code), vat = category ? vatLabel(text(group, category)) : "", vatShare = vatRate ? percent(text(group, vatRate)) : "";
    return { label: [`${label}${why ? `: ${why}` : ""}${key ? ` (Schlüssel ${key})` : ""}`, share && of ? `${share} von ${of}` : share || (of && `Grundbetrag ${of}`), [vat, vatShare].filter(Boolean).join(" ")].filter(Boolean).join(" · "), value: money(group, amount) };
  };

  const seller = findGroup(root, "BG-4"), buyer = findGroup(root, "BG-7"), payee = findGroup(root, "BG-10"), representative = findGroup(root, "BG-11"), delivery = findGroup(root, "BG-13"), payment = findGroup(root, "BG-16"), totals = findGroup(root, "BG-22"), process = findGroup(root, "BG-2");
  const type = text(root, "BT-3"), number = text(root, "BT-1"), label = typeLabel(type);
  const info = [{ label: "Rechnungsnummer", value: number }, ...rows(root, ["BT-2", "BT-9"], dateDe), ...(type ? [{ label: "Dokumentart", value: `${label} (${type})` }] : [])].filter((row) => row.value);
  const period = findGroup(root, "BG-14");
  const deliveryRows = [...rows(delivery, ["BT-70"]), ...address(delivery && findGroup(delivery, "BG-15"), ["BT-75", "BT-76", "BT-165", "BT-78", "BT-77", "BT-79", "BT-80"]), ...rows(delivery, ["BT-71"]), ...rows(delivery, ["BT-72"], dateDe), ...rows(period, ["BT-73", "BT-74"], dateDe)];
  const parties = [
    { title: "Lieferung und Leistung", rows: deliveryRows },
    { title: "Abweichender Zahlungsempfänger", rows: rows(payee, ["BT-59", "BT-60", "BT-61"]) },
    { title: "Steuervertretung des Rechnungsstellers", rows: [...rows(representative, ["BT-62"]), ...address(representative && findGroup(representative, "BG-12"), ["BT-64", "BT-65", "BT-164", "BT-67", "BT-66", "BT-68", "BT-69"]), ...rows(representative, ["BT-63"])] },
  ].filter((party) => party.rows.length);

  const lines: InvoiceLine[] = [];
  const addLine = (group: InvoiceGroup, depth: number) => {
    const item = groupsOf(group, "BG-31")[0], price = groupsOf(group, "BG-29")[0], tax = groupsOf(group, "BG-30")[0], range = groupsOf(group, "BG-26")[0];
    const list = (entries: Row[]) => entries.map((row) => `${row.label}: ${row.value}`);
    const baseQuantity = text(price, "BT-149"), baseUnit = text(price, "BT-150"), unit = text(group, "BT-130"), net = money(price, "BT-146");
    // Manche Rechnungen führen ganze Wörter als Positionskennung; die schmale Spalte zeigt nur kurze.
    const identifier = text(group, "BT-126"), short = identifier.length <= 7;
    const from = dateDe(text(range, "BT-134")), to = dateDe(text(range, "BT-135"));
    lines.push({
      depth, position: short ? identifier : "", name: text(item, "BT-153") || "Ohne Bezeichnung",
      details: [
        ...(short ? [] : [`Positionskennung: ${identifier}`]),
        ...all(item, "BT-154").map((value) => value.value), ...all(group, "BT-127").map((value) => value.value),
        ...groupsOf(item ?? group, "BG-32").map((attribute) => `${text(attribute, "BT-160")}: ${text(attribute, "BT-161")}`),
        ...list(rows(item, ["BT-155", "BT-156", "BT-157", "BT-158"])), ...list(rows(item, ["BT-159"], countryLabel)), ...list(rows(group, ["BT-128", "BT-132", "BT-133"])),
        ...(from || to ? [`Zeitraum: ${from || "…"} bis ${to || "…"}`] : []),
        ...(price?.fields["BT-148"] ? [`Listenpreis: ${money(price, "BT-148")}`] : []), ...(price?.fields["BT-147"] ? [`Preisnachlass: ${money(price, "BT-147")}`] : []),
        ...groupsOf(group, "BG-27").map((entry) => { const row = allowance(entry, "Nachlass", ["BT-136", "BT-137", "BT-138", "BT-139", "BT-140"]); return `${row.label}: ${row.value}`; }),
        ...groupsOf(group, "BG-28").map((entry) => { const row = allowance(entry, "Zuschlag", ["BT-141", "BT-142", "BT-143", "BT-144", "BT-145"]); return `${row.label}: ${row.value}`; }),
      ].filter(Boolean),
      quantity: [decimalDe(text(group, "BT-129")), unitLabel(unit)].filter(Boolean).join(" "),
      price: net && baseQuantity && decimalDe(baseQuantity) !== "1" ? `${net} je ${decimalDe(baseQuantity)} ${unitLabel(baseUnit || unit)}`.trim() : net,
      vat: [percent(text(tax, "BT-152")), tax && text(tax, "BT-151") !== "S" ? vatLabel(text(tax, "BT-151")) : ""].filter(Boolean).join(" "),
      net: money(group, "BT-131"),
    });
    for (const child of groupsOf(group, "BG-DEX-01")) addLine(child, depth + 1);
  };
  for (const group of groupsOf(root, "BG-25")) addLine(group, 0);

  const totalRows: InvoiceView["totals"] = [
    { label: LABELS["BT-106"], value: money(totals, "BT-106") },
    ...groupsOf(root, "BG-20").map((group) => { const row = allowance(group, "Nachlass", ["BT-92", "BT-93", "BT-94", "BT-97", "BT-98", "BT-95", "BT-96"]); return { ...row, value: row.value && `− ${row.value}` }; }),
    ...groupsOf(root, "BG-21").map((group) => { const row = allowance(group, "Zuschlag", ["BT-99", "BT-100", "BT-101", "BT-104", "BT-105", "BT-102", "BT-103"]); return { ...row, value: row.value && `+ ${row.value}` }; }),
    ...["BT-107", "BT-108", "BT-109", "BT-110", "BT-111"].map((id) => ({ label: LABELS[id], value: money(totals, id) })),
    { label: LABELS["BT-112"], value: money(totals, "BT-112"), strong: true },
    ...["BT-113", "BT-114"].map((id) => ({ label: LABELS[id], value: money(totals, id) })),
    ...groupsOf(root, "BG-DEX-09").map((group) => ({ label: `Fremdzahlung${group.fields["BT-DEX-003"] ? `: ${text(group, "BT-DEX-003")}` : ""}${group.fields["BT-DEX-001"] ? ` (${text(group, "BT-DEX-001")})` : ""}`, value: money(group, "BT-DEX-002") })),
    { label: LABELS["BT-115"], value: money(totals, "BT-115"), strong: true },
  ].filter((row) => row.value);
  const due = totalRows.find((row) => row.label === LABELS["BT-115"])?.value;
  if (due) info.push({ label: LABELS["BT-115"], value: due });
  const vat = groupsOf(root, "BG-23").map((group) => ({ category: vatLabel(text(group, "BT-118")), rate: percent(text(group, "BT-119")), base: money(group, "BT-116"), tax: money(group, "BT-117"), note: [text(group, "BT-120"), text(group, "BT-121")].filter(Boolean).join(" · ") }));

  const accounts = payment ? groupsOf(payment, "BG-17") : [];
  const paymentRows = [
    ...rows(payment, ["BT-81"], paymentLabel), ...rows(payment, ["BT-82"]),
    ...accounts.flatMap((group, index) => { const suffix = accounts.length > 1 ? ` (Konto ${index + 1})` : ""; return [...rows(group, ["BT-85"]), ...rows(group, ["BT-84"], (value) => (/^[A-Z]{2}\d{2}/i.test(value) ? value.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ") : value)), ...rows(group, ["BT-86"])].map((row) => ({ ...row, label: `${row.label}${suffix}` })); }),
    ...rows(payment, ["BT-83"]), ...(payment ? [...groupsOf(payment, "BG-18").flatMap((group) => rows(group, ["BT-87", "BT-88"])), ...groupsOf(payment, "BG-19").flatMap((group) => rows(group, ["BT-89", "BT-90", "BT-91"]))] : []),
    ...rows(root, ["BT-20"], (value) => value.trim()),
  ];
  const notes = groupsOf(root, "BG-1").flatMap((group) => all(group, "BT-22").map((value) => { const note = noteParts(text(group, "BT-21"), value.value); return { label: note.label || "Hinweis", value: note.text }; }));
  const references = [
    ...rows(root, ["BT-10", "BT-13", "BT-14", "BT-12", "BT-11", "BT-16", "BT-15", "BT-17", "BT-18", "BT-19"]),
    ...groupsOf(root, "BG-3").map((group) => ({ label: "Frühere Rechnung", value: [text(group, "BT-25"), group.fields["BT-26"] ? `vom ${dateDe(text(group, "BT-26"))}` : ""].filter(Boolean).join(" ") })),
    ...rows(root, ["BT-7"], dateDe), ...rows(root, ["BT-8"], taxPointLabel), ...rows(root, ["BT-5", "BT-6"]), ...rows(process, ["BT-24", "BT-23"]),
  ];
  const files = groupsOf(root, "BG-24").map((group): InvoiceFile => {
    const content = all(group, "BT-125")[0], reference = text(group, "BT-122");
    return { name: content?.filename || reference || "Anlage", description: [reference && content?.filename ? reference : "", text(group, "BT-123")].filter(Boolean).join(" · "), mime: (content?.mime ?? "").toLowerCase(), base64: content?.value ?? "", url: text(group, "BT-124") };
  });

  const party = (group: InvoiceGroup | undefined, ids: string[], addressId: string, addressFields: string[], contactId: string, contactFields: string[]) => [...rows(group, ids.slice(0, 2)), ...address(group && findGroup(group, addressId), addressFields), ...rows(group && findGroup(group, contactId), contactFields), ...rows(group, ids.slice(2))];
  const view: InvoiceView = {
    title: `${label}${number ? ` ${number}` : ""}`, format: summary.format, warnings: summary.warnings, info,
    seller: party(seller, ["BT-27", "BT-28", "BT-31", "BT-32", "BT-30", "BT-29", "BT-34", "BT-33"], "BG-5", ["BT-35", "BT-36", "BT-162", "BT-38", "BT-37", "BT-39", "BT-40"], "BG-6", ["BT-41", "BT-42", "BT-43"]),
    buyer: party(buyer, ["BT-44", "BT-45", "BT-48", "BT-47", "BT-46", "BT-49"], "BG-8", ["BT-50", "BT-51", "BT-163", "BT-53", "BT-52", "BT-54", "BT-55"], "BG-9", ["BT-56", "BT-57", "BT-58"]),
    parties, lines, totals: totalRows, vat, payment: paymentRows, notes, references, files, extras: [],
  };
  const leftovers = (group: InvoiceGroup): Row[] => [
    ...Object.entries(group.fields).flatMap(([id, values]) => values.filter((value) => !used.has(value) && id !== "BT-125").map((value) => ({ label: [GROUP_LABELS[group.id], LABELS[id] ?? id].filter(Boolean).join(" · "), value: value.value }))),
    ...group.groups.flatMap(leftovers),
  ];
  view.extras = [...leftovers(root), ...invoice.extras.map((entry) => ({ label: entry.path, value: entry.value }))];
  return limitView(view);
}

// Weit über jeder echten Rechnung; ohne Grenze ließe sich der Server mit einer präparierten Datei lahmlegen.
const MAX_VALUE = 20_000, MAX_ROWS = 500, MAX_LINES = 2_000, MAX_TEXT = 600_000;
/** Begrenzt den Umfang der lesbaren Fassung und sagt es, wenn etwas fehlt. */
export function limitView(view: InvoiceView): InvoiceView {
  let left = MAX_TEXT, shortened = false;
  const cut = <T>(value: T): T => {
    if (Array.isArray(value)) {
      const kept: unknown[] = [];
      for (const entry of value) { if (kept.length >= MAX_ROWS || left <= 0) { shortened = true; break; } kept.push(cut(entry)); }
      return kept as T;
    }
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === "base64" ? entry : cut(entry)])) as T;
    if (typeof value !== "string") return value;
    const allowed = Math.max(0, Math.min(MAX_VALUE, left));
    left -= Math.min(value.length, allowed);
    if (value.length <= allowed) return value;
    shortened = true;
    return `${cutText(value, allowed)} …` as T;
  };
  // Eckdaten zuerst, damit umfangreiche Positionen oder Zusatzangaben sie nie verdrängen.
  const { lines, extras, notes, files, ...facts } = view;
  const limited = { ...cut(facts), files: cut(files), notes: cut(notes) };
  const shownLines: InvoiceLine[] = [];
  for (const line of lines) { if (shownLines.length >= MAX_LINES || left <= 0) { shortened = true; break; } shownLines.push(cut(line)); }
  const result: InvoiceView = { ...limited, lines: shownLines, extras: cut(extras) };
  return shortened ? { ...result, warnings: [...result.warnings, "Diese Rechnung ist sehr umfangreich; die lesbare Fassung ist deshalb gekürzt. Alle Angaben stehen in der XML-Datei."] } : result;
}
