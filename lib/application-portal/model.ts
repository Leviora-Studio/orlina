// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Datenmodell des Antragsassistenten (docs/ANTRAGSPORTAL_PLAN.md). Client-tauglich:
// dieselben Prüfungen laufen im Browser als Hinweis und auf dem Server verbindlich.
import { validDate, validIban } from "@/lib/cashbook/validation";
import { emailAddressSchema } from "@/lib/email-validation";
import { formatCents, MAX_AMOUNT_CENTS } from "@/lib/money";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";

export const MAX_ITEMS = 50;
export const MAX_ITEM_CENTS = 100_000_000; // 1 Mio. € je Position
/** Obergrenze der Gesamtsumme (bleibt unter int4-Maximum von cards.requested_amount). */
export const MAX_TOTAL_CENTS = MAX_AMOUNT_CENTS;
export const MAX_TEXT = 200;
export const MAX_DESCRIPTION = 20_000;
export const MAX_REASON = 2_000;
export const MAX_URL = 2_000;
export const MAX_PARTICIPANTS = 1_000_000;
export const DRAFT_RETENTION_DAYS = 30;
export const MAX_VERSIONS = 10;
export const MAX_DRAFTS_PER_DAY = 20;

/** SEPA-Länder (IBAN-Präfix), für Überweisungen aus Anlage B. */
export const SEPA_COUNTRIES = new Set(["AD","AT","BE","BG","CH","CY","CZ","DE","DK","EE","ES","FI","FR","GB","GI","GR","HR","HU","IE","IS","IT","LI","LT","LU","LV","MC","MT","NL","NO","PL","PT","RO","SE","SI","SK","SM","VA","AX","GF","GP","MQ","RE","YT","PM","BL","MF","GG","JE","IM"]);

export type DraftOffer = { url: string; priceCents: number | null };
export type DraftItem = {
  id: string;
  label: string;
  amountCents: number | null;
  invoice: boolean;
  productName: string;
  productUrl: string;
  offers: DraftOffer[];
  offerReason: string;
};
export type DraftData = {
  applicant: { name: string; email: string };
  event: { title: string; date: string; place: string; participants: number | null; description: string };
  items: DraftItem[];
  /** Schritt „Kauf auf Rechnung“ wurde mindestens einmal bestätigt. */
  invoiceChosen: boolean;
  /** Übersicht „Kauf auf Quittung“ wurde bestätigt. */
  receiptConfirmed: boolean;
  payee: { holder: string; iban: string; bank: string; reason: string };
  /** Kontoinhaber folgt dem Namen, bis er ausdrücklich geändert wird. */
  holderTouched: boolean;
};

export type StepKey = "student_card" | "person" | "event" | "costs" | "invoice" | "annex_a" | "receipt" | "annex_b" | "summary" | "preview" | "submit";
export const STEPS: { key: StepKey; label: string }[] = [
  { key: "student_card", label: "Studierendenausweis" },
  { key: "person", label: "Angaben zu dir" },
  { key: "event", label: "Veranstaltung" },
  { key: "costs", label: "Kostenaufstellung" },
  { key: "invoice", label: "Kauf auf Rechnung" },
  { key: "annex_a", label: "Anlage A" },
  { key: "receipt", label: "Kauf auf Quittung" },
  { key: "annex_b", label: "Anlage B" },
  { key: "summary", label: "Gesamtübersicht" },
  { key: "preview", label: "Antrag prüfen" },
  { key: "submit", label: "Einreichen" },
];

export function emptyDraft(): DraftData {
  return {
    applicant: { name: "", email: "" },
    event: { title: "", date: "", place: "", participants: null, description: "" },
    items: [],
    invoiceChosen: false,
    receiptConfirmed: false,
    payee: { holder: "", iban: "", bank: "", reason: "" },
    holderTouched: false,
  };
}

// Einzelne Surrogate (z. B. ein beim Kürzen halbiertes Emoji) lehnt PostgreSQL in jsonb ab;
// sie würden das automatische Speichern dauerhaft scheitern lassen.
const loneSurrogates = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const str = (value: unknown, max: number) => typeof value === "string" ? value.replace(/\u0000/g, "").slice(0, max).replace(loneSurrogates, "") : "";
const cents = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_ITEM_CENTS ? value : null;
const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Robustes Einlesen gespeicherter bzw. vom Browser gesendeter Entwurfsdaten. */
export function normalizeDraft(raw: unknown): DraftData {
  const data = record(raw), applicant = record(data.applicant), event = record(data.event), payee = record(data.payee);
  const items = Array.isArray(data.items) ? data.items.slice(0, MAX_ITEMS).map((value, index) => {
    const item = record(value);
    const offers = Array.isArray(item.offers) ? item.offers.slice(0, 2).map((offer) => ({ url: str(record(offer).url, MAX_URL).trim(), priceCents: cents(record(offer).priceCents) })) : [];
    return {
      id: str(item.id, 40).replace(/[^A-Za-z0-9_-]/g, "") || `p${index + 1}`,
      label: str(item.label, MAX_TEXT),
      amountCents: cents(item.amountCents),
      invoice: item.invoice === true,
      productName: str(item.productName, MAX_TEXT),
      productUrl: str(item.productUrl, MAX_URL).trim(),
      offers,
      offerReason: str(item.offerReason, MAX_REASON),
    };
  }) : [];
  const participants = typeof event.participants === "number" && Number.isSafeInteger(event.participants) && event.participants >= 0 && event.participants <= MAX_PARTICIPANTS ? event.participants : null;
  return {
    applicant: { name: str(applicant.name, MAX_TEXT), email: str(applicant.email, 254).trim() },
    event: { title: str(event.title, MAX_TEXT), date: str(event.date, 10), place: str(event.place, MAX_TEXT), participants, description: str(event.description, MAX_DESCRIPTION) },
    items,
    invoiceChosen: data.invoiceChosen === true,
    receiptConfirmed: data.receiptConfirmed === true,
    payee: { holder: str(payee.holder, MAX_TEXT), iban: str(payee.iban, 42).toUpperCase().replace(/\s+/g, ""), bank: str(payee.bank, MAX_TEXT), reason: str(payee.reason, MAX_REASON) },
    holderTouched: data.holderTouched === true,
  };
}

/**
 * Eingangsbereinigung beim verbindlichen Einreichen (lib/text.ts): einzeilige Angaben
 * ohne Umbrüche, Tabulatoren und Steuerzeichen, Freitexte mit erhaltenen Absätzen.
 * Erst hier, damit das automatische Speichern Eingaben während des Tippens nicht verändert.
 */
export function sanitizeDraftForSubmission(data: DraftData): DraftData {
  const line = (value: string) => sanitizeSingleLine(value);
  const text = (value: string) => sanitizeMultiLine(value);
  return {
    ...data,
    applicant: { name: line(data.applicant.name), email: line(data.applicant.email) },
    event: { ...data.event, title: line(data.event.title), place: line(data.event.place), description: text(data.event.description) },
    items: data.items.map((item) => ({ ...item, label: line(item.label), productName: line(item.productName), productUrl: line(item.productUrl), offers: item.offers.map((offer) => ({ ...offer, url: line(offer.url) })), offerReason: text(item.offerReason) })),
    payee: { holder: line(data.payee.holder), iban: line(data.payee.iban), bank: line(data.payee.bank), reason: text(data.payee.reason) },
  };
}

export const invoiceItems = (data: DraftData) => data.items.filter((item) => item.invoice);
export const receiptItems = (data: DraftData) => data.items.filter((item) => !item.invoice);

export function totals(data: DraftData) {
  const sum = (items: DraftItem[]) => items.reduce((total, item) => total + (item.amountCents ?? 0), 0);
  return { a: sum(invoiceItems(data)), b: sum(receiptItems(data)), total: sum(data.items) };
}

/** Schritte, die für den aktuellen Entwurf gelten (Anlage A/B entfallen ohne Positionen). */
export function visibleSteps(data: DraftData): StepKey[] {
  return STEPS.map((step) => step.key).filter((key) => {
    if (key === "annex_a") return invoiceItems(data).length > 0;
    if (key === "receipt" || key === "annex_b") return receiptItems(data).length > 0;
    return true;
  });
}

export const offersRequired = (item: DraftItem, thresholdCents: number) => item.invoice && (item.amountCents ?? 0) >= thresholdCents;
export const cheaperOffer = (item: DraftItem) => item.offers.some((offer) => offer.priceCents != null && item.amountCents != null && offer.priceCents < item.amountCents);

/**
 * Link aus dem Antrag (Produkt, Vergleichsangebot) als sicheres Linkziel: nur http(s)
 * ohne Zugangsdaten, sonst null (dann als reiner Text anzeigen, nie als href).
 */
export function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value || value.length > MAX_URL) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password && !!url.hostname ? url.href : null;
  } catch { return null; }
}
const validUrl = (value: string) => safeHttpUrl(value) != null;
/** Vergleichsform für die Prüfung auf verschiedene Links (normalisiert, ohne Groß-/Kleinschreibung). */
const comparableUrl = (value: string) => (safeHttpUrl(value) ?? value).toLowerCase();

export type DraftContext = { hasStudentCard: boolean; locationValid: boolean; thresholdCents: number };

/** Prüfung je Schritt. Leere Liste = Schritt vollständig. */
export function stepIssues(data: DraftData, context: DraftContext): Record<StepKey, string[]> {
  const issues = Object.fromEntries(STEPS.map((step) => [step.key, [] as string[]])) as Record<StepKey, string[]>;
  if (!context.hasStudentCard) issues.student_card.push("Bitte lade deinen Studierendenausweis hoch.");
  const { applicant, event, payee } = data;
  if (!applicant.name.trim()) issues.person.push("Bitte gib deinen Namen an.");
  if (!emailAddressSchema.safeParse(applicant.email).success) issues.person.push("Bitte gib eine gültige E-Mail-Adresse an.");
  if (!context.locationValid) issues.person.push("Bitte wähle einen Standort.");
  if (!event.title.trim()) issues.event.push("Bitte gib einen Veranstaltungstitel an.");
  if (!validDate(event.date)) issues.event.push("Bitte gib das Datum der Veranstaltung an.");
  if (!event.place.trim()) issues.event.push("Bitte gib den Ort an.");
  if (event.participants == null || event.participants < 1) issues.event.push("Bitte gib die erwartete Teilnehmerzahl an.");
  if (!event.description.trim()) issues.event.push("Bitte beschreibe dein Vorhaben.");
  if (!data.items.length) issues.costs.push("Bitte gib mindestens einen Antragsgegenstand an.");
  if (data.items.length > MAX_ITEMS) issues.costs.push(`Höchstens ${MAX_ITEMS} Positionen sind möglich.`);
  if (totals(data).total > MAX_TOTAL_CENTS) issues.costs.push(`Die Gesamtsumme darf höchstens ${formatCents(MAX_TOTAL_CENTS)} betragen.`);
  data.items.forEach((item, index) => {
    const name = item.label.trim() || `Position ${index + 1}`;
    if (!item.label.trim()) issues.costs.push(`Position ${index + 1}: Bitte gib einen Antragsgegenstand an.`);
    if (item.amountCents == null || item.amountCents < 1) issues.costs.push(`${name}: Bitte gib einen Betrag über 0 € an.`);
    if (!item.invoice) return;
    if (!validUrl(item.productUrl)) issues.annex_a.push(`${name}: Bitte gib einen gültigen Produktlink (http/https) an.`);
    if (offersRequired(item, context.thresholdCents)) {
      const offers = item.offers.slice(0, 2);
      if (offers.length < 2 || offers.some((offer) => !validUrl(offer.url) || offer.priceCents == null || offer.priceCents < 1))
        issues.annex_a.push(`${name}: Ab ${formatCents(context.thresholdCents)} brauchst du zwei Vergleichsangebote mit Link und Preis.`);
      const urls = [item.productUrl, ...offers.map((offer) => offer.url)].filter(Boolean).map(comparableUrl);
      if (new Set(urls).size !== urls.length) issues.annex_a.push(`${name}: Produktlink und Vergleichsangebote müssen verschiedene Links sein.`);
      if (cheaperOffer(item) && !item.offerReason.trim()) issues.annex_a.push(`${name}: Ein Vergleichsangebot ist günstiger. Bitte begründe kurz, warum du das gewählte Produkt nimmst.`);
    }
  });
  if (!data.invoiceChosen && data.items.length) issues.invoice.push("Bitte wähle aus, was der StuRa auf Rechnung kaufen soll (oder nichts davon).");
  if (receiptItems(data).length) {
    if (!data.receiptConfirmed) issues.receipt.push("Bitte bestätige die Gegenstände, die auf Quittung beantragt werden.");
    if (!payee.holder.trim()) issues.annex_b.push("Bitte gib den Kontoinhaber an.");
    if (!validIban(payee.iban)) issues.annex_b.push("Bitte gib eine gültige IBAN an.");
    else if (!SEPA_COUNTRIES.has(payee.iban.slice(0, 2))) issues.annex_b.push("Bitte gib eine IBAN aus dem SEPA-Raum an.");
    if (!payee.bank.trim()) issues.annex_b.push("Bitte gib die Bank an.");
    if (!payee.reason.trim()) issues.annex_b.push("Bitte begründe, warum diese Gegenstände auf Quittung gekauft werden.");
  }
  return issues;
}

/** Alle Fehler bis einschließlich der Gesamtübersicht (Voraussetzung für Vorschau und Einreichen). */
export function blockingIssues(data: DraftData, context: DraftContext): { step: StepKey; message: string }[] {
  const all = stepIssues(data, context), steps = visibleSteps(data);
  return steps.filter((step) => step !== "summary" && step !== "preview" && step !== "submit").flatMap((step) => all[step].map((message) => ({ step, message })));
}

/** IBAN gekürzt für die öffentliche Statusseite. */
export function maskIban(iban: string): string {
  const value = iban.replace(/\s+/g, "");
  if (value.length < 8) return "••••";
  return `${value.slice(0, 4)} •••• •••• ${value.slice(-4)}`;
}

export function groupIban(iban: string): string {
  return iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();
}

/** Fester Hinweis zu Resten: rot und fett vor dem verbindlichen Einreichen, im Antrags-PDF und in der Antragsannahme. */
export const REMAINDER_NOTICE = "Übrig gebliebene Reste (z. B. nicht verbrauchte Waren oder Materialien) müssen dem StuRa zur Verfügung gestellt werden.";

/** Platzhalter „[Anlage B]“ im Erklärungstext: Absatz erscheint nur mit Anlage-B-Positionen. */
export function declarationParagraphs(text: string, hasReceipts: boolean): string[] {
  return text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean)
    .filter((paragraph) => hasReceipts || !paragraph.startsWith("[Anlage B]"))
    .map((paragraph) => paragraph.replace(/^\[Anlage B\]\s*/, ""));
}
