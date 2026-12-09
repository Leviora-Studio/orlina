// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Zentrale Konstanten für Stammdaten, Default-Vorlagen und Feldschlüssel.

// Beispiel-Standorte (Startbestand via `npm run db:seed`) — beliebig anpassbar.
export const LOCATION_NAMES = [
  "Standort A",
  "Standort B",
  "Standort C",
  "Zentrale",
] as const;

// Default-Status-Vorlage für neue Boards (Reihenfolge = position).
export const DEFAULT_STATUSES: { name: string; isArchiveTrigger?: boolean }[] = [
  { name: "Eingegangen" },
  { name: "Geprüft / Geplant für Sitzung" },
  { name: "Angenommen / Abgelehnt" },
  { name: "Wartend auf Auflagen" },
  { name: "Warten auf Antwort" },
  { name: "Anweisung erfolgt", isArchiveTrigger: true },
];

// Anhang-Typen: benannte Slots (je max. 1) + "other" (unbegrenzt).
export const ATTACHMENT_KINDS = [
  "finance_request",
  "annex_a",
  "annex_b",
  "student_card",
  "other",
  // Antragsportal: Antragsbescheid und frühere Antragsfassungen (Migration 0122).
  "decision",
  "previous_version",
] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

export const NAMED_SLOT_KINDS: AttachmentKind[] = [
  "finance_request",
  "annex_a",
  "annex_b",
  "student_card",
];

/**
 * Anzeigenamen der Anhang-Slots — EINZIGE Quelle für die Beschriftung.
 * Schlüssel ist `attachments.kind`; das Label wird NICHT in der Datenbank
 * gespeichert, sondern immer hieraus abgeleitet. Ein Umbenennen wirkt damit
 * sofort auch für alte Anträge, ohne Migration.
 *
 * Bewusst NICHT hierher gehört `SLOT_LABEL` in `lib/attachments.ts`: Das sind
 * Bausteine für automatische DATEINAMEN und deshalb ohne Leerzeichen
 * („AnlageA"). Beide zusammenzulegen würde erzeugte Dateinamen verändern.
 */
export const ATTACHMENT_KIND_LABELS: Record<AttachmentKind, string> = {
  finance_request: "Finanzantrag",
  annex_a: "Anlage A",
  annex_b: "Anlage B",
  student_card: "Studierendenausweis",
  other: "Weitere Dateien",
  decision: "Antragsbescheid",
  previous_version: "Frühere Fassung",
};

// Pro Board konfigurierbare Kartenfelder (Sichtbarkeit). Titel, Erstellungs-
// zeitpunkt und Letzte Änderung sind IMMER sichtbar und nicht enthalten.
// "titel" ist immer sichtbar und daher NICHT abschaltbar (nicht enthalten).
export const CARD_FIELD_KEYS = [
  "number",
  "applicant",
  "submitter_email",
  "budget_title",
  "requested_amount",
  "approved_amount",
  "actual_amount",
  "creator",
  "assignee",
  "deadline",
  "meeting",
  "event_date",
  "decision_ref",
  "instruction_date",
  "transfer_date",
  "priority",
  "account",
  "finance_request",
  "annex_a",
  "annex_b",
  "student_card",
  "other_pdfs",
  "receipts",
  "notes",
  "applicant_note",
] as const;
export type CardFieldKey = (typeof CARD_FIELD_KEYS)[number];

/** Optional single-value finance fields retained exclusively on legacy boards. */
export const LEGACY_FINANCE_FIELD_KEYS: readonly CardFieldKey[] = ["account", "budget_title", "approved_amount", "actual_amount", "instruction_date", "transfer_date"];

// Anhang-Slots (eigener Bereich, nicht im Felder-Grid sortierbar)
export const ATTACHMENT_FIELD_KEYS = [
  "finance_request",
  "annex_a",
  "annex_b",
  "student_card",
  "other_pdfs",
  "receipts",
] as const;

// Editierbare Felder (im Felder-Grid, Reihenfolge pro Board einstellbar)
export const EDITABLE_FIELD_KEYS = CARD_FIELD_KEYS.filter(
  (k) => !ATTACHMENT_FIELD_KEYS.includes(k as (typeof ATTACHMENT_FIELD_KEYS)[number]),
);

export const CARD_FIELD_LABELS: Record<CardFieldKey, string> = {
  number: "Antragsnummer",
  applicant: "Antragsteller",
  submitter_email: "E-Mail-Adresse",
  budget_title: "Haushaltstitel",
  requested_amount: "Beantragter Betrag (€)",
  approved_amount: "Genehmigter Betrag (€)",
  actual_amount: "Tatsächliche Ausgaben (€)",
  instruction_date: "Anweisungsdatum",
  transfer_date: "Überweisungsdatum",
  creator: "Ersteller",
  assignee: "Zugewiesen zu",
  deadline: "Deadline",
  meeting: "Sitzung",
  event_date: "Veranstaltungsdatum",
  decision_ref: "Beschlussreferenz",
  priority: "Priorität",
  account: "Konto",
  // Die vier Anhang-Slots beziehen ihre Beschriftung aus der gemeinsamen
  // Quelle, damit Board-Einstellungen und öffentliche Ansicht nicht
  // auseinanderlaufen. `other_pdfs` ist ein Feld-Schlüssel ohne eigenen Slot
  // (entspricht kind 'other') und behält deshalb seinen eigenen Text.
  finance_request: ATTACHMENT_KIND_LABELS.finance_request,
  annex_a: ATTACHMENT_KIND_LABELS.annex_a,
  annex_b: ATTACHMENT_KIND_LABELS.annex_b,
  student_card: ATTACHMENT_KIND_LABELS.student_card,
  other_pdfs: "Dateien (PDF)",
  receipts: "Quittungen",
  notes: "Notizen",
  applicant_note: "Hinweis für Antragsteller",
};

// Default-Prioritäten, die beim ersten Start angelegt werden (frei im Admin
// verwaltbar — Anzahl, Bezeichnung und Farbe sind danach nicht mehr fest).
export const DEFAULT_PRIORITIES: { label: string; color: string }[] = [
  { label: "Niedrig", color: "slate" },
  { label: "Mittel", color: "amber" },
  { label: "Hoch", color: "red" },
];

// Auswählbare Badge-Farben für Prioritäten (im Admin-Panel anpassbar).
// Die Klassen müssen statisch im Quelltext stehen, damit Tailwind sie behält.
export const PRIORITY_COLOR_OPTIONS = [
  // Weiches Badge-Schema (DESIGN.md §3.3): Fläche 50, Text 800, Ring 200.
  { value: "slate", label: "Grau", badge: "bg-slate-50 text-slate-700 ring-1 ring-inset ring-slate-200" },
  { value: "blue", label: "Blau", badge: "bg-blue-50 text-blue-800 ring-1 ring-inset ring-blue-200" },
  { value: "green", label: "Grün", badge: "bg-green-50 text-green-800 ring-1 ring-inset ring-green-200" },
  { value: "amber", label: "Gelb", badge: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200" },
  { value: "orange", label: "Orange", badge: "bg-orange-50 text-orange-800 ring-1 ring-inset ring-orange-200" },
  { value: "red", label: "Rot", badge: "bg-red-50 text-red-800 ring-1 ring-inset ring-red-200" },
  { value: "violet", label: "Violett", badge: "bg-violet-50 text-violet-800 ring-1 ring-inset ring-violet-200" },
] as const;

export function priorityBadgeClass(color: string): string {
  return (
    PRIORITY_COLOR_OPTIONS.find((o) => o.value === color)?.badge ??
    "bg-slate-50 text-slate-700 ring-1 ring-inset ring-slate-200"
  );
}

// Welche Anhänge auf der öffentlichen Statusseite (per Token) sichtbar sind.
// Der Studierendenausweis bleibt bewusst intern.
export const PUBLIC_ATTACHMENT_KINDS = [
  "finance_request",
  "annex_a",
  "annex_b",
  "other",
] as const;

// Maximale Anzahl öffentlich nachgereichter Dateien (Missbrauchsschutz).
export const MAX_PUBLIC_OTHER_FILES = 30;

// Felder, aus denen der Nextcloud-Archiv-Ordnername gebaut werden kann
// (pro Board konfigurierbar). Reihenfolge = Reihenfolge im Ordnernamen.
export const ARCHIVE_FOLDER_FIELDS = [
  { key: "number", label: "Antragsnummer", example: "A2_2026" },
  { key: "title", label: "Titel", example: "Grillabend am FB5" },
  { key: "applicant", label: "Antragsteller", example: "Max Mustermann" },
  { key: "budget_title", label: "Haushaltstitel", example: "427 11" },
  { key: "meeting", label: "Sitzung", example: "2026-04-01" },
  { key: "instruction_date", label: "Anweisungsdatum", example: "2026-05-01" },
  { key: "deadline", label: "Deadline", example: "2026-06-01" },
  { key: "id", label: "Karten-ID", example: "42" },
] as const;
export const ARCHIVE_FOLDER_FIELD_KEYS = ARCHIVE_FOLDER_FIELDS.map((f) => f.key);
export const DEFAULT_ARCHIVE_FOLDER_FIELDS = "number,title";
// Leeres Eingabefeld → Leerzeichen als Trennzeichen.
export const DEFAULT_ARCHIVE_FOLDER_SEPARATOR = " ";

// Upload-Limits & erlaubte MIME-Typen
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB pro Datei (einzige Grenze)
export const PDF_MIME = ["application/pdf"];
export const AUSWEIS_MIME = ["application/pdf", "image/png", "image/jpeg"];
export const AVATAR_MIME = ["image/png", "image/jpeg", "image/webp"];

// Signatur-Zertifikat (PKCS#12). Browser senden für .p12/.pfx uneinheitliche
// MIME-Typen (oft leer/octet-stream) — daher wird zusätzlich die Endung geprüft.
export const CERTIFICATE_MIME = [
  "application/x-pkcs12",
  "application/pkcs12",
  "application/octet-stream",
  "",
];
export const CERTIFICATE_EXT = [".p12", ".pfx"];
export const MAX_CERTIFICATE_BYTES = 1 * 1024 * 1024; // 1 MB reicht für ein .p12 weit

// Antragsformular-Dokumente (Admin): erlaubte Endungen (Whitelist). Bewusst
// OHNE .html/.svg/.xml u. ä. (Skript-/XSS-Vektoren). Anzeige/Serving mit nosniff;
// nur PDF/Bilder werden inline ausgeliefert, der Rest als Download.
export const FORM_DOC_EXT = [
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".odt",
  ".ods",
  ".odp",
  ".txt",
  ".csv",
];

// ZIP-Download aller Karten-Dokumente: Gesamtgröße begrenzen. Der Container wird
// vollständig im Speicher gebaut (RAM-Schutz) und nutzt nur 32-Bit-Felder
// (kein Zip64) — das Limit hält uns mit Sicherheitsabstand unter der 4-GB-Grenze.
export const ZIP_MAX_TOTAL_BYTES = 200 * 1024 * 1024; // 200 MB unkomprimiert

export const TOKEN_LENGTH = 30;
export const TOKEN_ALPHABET =
  "0123456789abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";

// Board-Trigger mit optionalen Zuweisungs-Aktionen (board_trigger_assignments).
// Reihenfolge = Ausführungsreihenfolge, falls mehrere gleichzeitig auslösen:
// erst das öffentliche Ereignis, dann die Trigger der erreichten Spalte.
export const TRIGGER_KINDS = [
  "resubmit",
  "receipt",
  "instruction",
  "transfer",
  "archive",
  "done",
] as const;
export type TriggerKind = (typeof TRIGGER_KINDS)[number];

export const TRIGGER_LABELS: Record<TriggerKind, string> = {
  resubmit: "Nachreichung",
  receipt: "Rückmeldung",
  instruction: "Anweisungsdatum",
  transfer: "Überweisungsdatum",
  archive: "Nextcloud-Archiv",
  done: "Done-Spalte",
};

/** All fields accepted by the public application form, including optional uploads. */
export const APPLICATION_CARD_FIELD_KEYS = [
  "applicant", "submitter_email", "finance_request", "student_card", "annex_a", "annex_b",
] as const satisfies readonly CardFieldKey[];

/** Mandatory public input mapped to optional card fields (title is always present). */
export const APPLICATION_REQUIRED_CARD_FIELD_KEYS = ["applicant", "submitter_email", "finance_request", "student_card"] as const satisfies readonly CardFieldKey[];
export const FEEDBACK_REQUIRED_CARD_FIELD_KEYS = ["notes"] as const satisfies readonly CardFieldKey[];
/** Auf Antragsboards immer aktiv: das Antragsportal füllt sie mit jedem eingereichten Antrag. */
export const APPLICATION_BOARD_CARD_FIELD_KEYS = ["applicant", "submitter_email", "event_date", "requested_amount"] as const satisfies readonly CardFieldKey[];
export const INVENTORY_REQUIRED_CARD_FIELD_KEYS = ["applicant", "submitter_email", "notes"] as const satisfies readonly CardFieldKey[];
