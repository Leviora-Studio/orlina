// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { mkdir, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { MAX_UPLOAD_BYTES, type AttachmentKind } from "@/lib/constants";
import { BIDI_CONTROLS, sanitizeSingleLine } from "@/lib/text";

// Bausteine für den automatischen DATEINAMEN — bewusst NICHT identisch mit
// `ATTACHMENT_KIND_LABELS` (lib/constants.ts): hier ohne Leerzeichen
// („AnlageA"), damit Dateinamen wie „A03_2026_AnlageA.pdf" entstehen. Wer die
// Anzeige-Beschriftung ändert, ändert damit absichtlich NICHT die Dateinamen
// bereits abgelegter oder künftiger Anhänge.
//
// 'other' (Weitere PDFs / Quittungen) ist bewusst NICHT enthalten → bleibt
// unter seinem Originalnamen. Nur explizite öffentliche Quittungsuploads
// erhalten in lib/public-workflow.ts das fortlaufende Quittungsschema.
const SLOT_LABEL: Partial<Record<AttachmentKind, string>> = {
  finance_request: "Finanzantrag",
  annex_a: "AnlageA",
  annex_b: "AnlageB",
  student_card: "Studierendenausweis",
};

/** Endung (mit Punkt, klein) aus einem Dateinamen; "" wenn keine plausible. */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  const ext = name.slice(dot).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(ext) ? ext : "";
}

// Kartenanhänge sind ausschließlich PDF, PNG oder JPEG. Gespeicherte Anzeigenamen
// tragen deshalb nur eine dazu passende Endung: Karten-ZIP und Nextcloud-Archiv
// übernehmen den Anzeigenamen, eine Endung wie „.html" oder „.exe" darf dort nie
// ankommen (der Inhalt wird außerhalb von Orlina nach der Endung geöffnet).
const UPLOAD_EXTENSIONS: Record<string, readonly string[]> = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
};

/** Zum geprüften Typ passende Endung; ohne bekannten Typ nur eine harmlose Original-Endung. */
function uploadExtension(originalName: string, mime?: string): string {
  const ext = extensionOf(originalName);
  const allowed = mime ? UPLOAD_EXTENSIONS[mime] : Object.values(UPLOAD_EXTENSIONS).flat();
  if (!allowed) return "";
  if (allowed.includes(ext)) return ext;
  return mime ? allowed[0] : "";
}

/**
 * Anzeigename eines hochgeladenen Kartenanhangs: Originalname, aber mit einer
 * zum geprüften Typ passenden Endung. Eine abweichende Endung bleibt als Teil
 * des Namens erhalten („bericht.html" → „bericht.html.pdf").
 */
export function canonicalUploadName(name: string, mime: string): string {
  const safe = displayFileName(name);
  const allowed = UPLOAD_EXTENSIONS[mime];
  if (!allowed || allowed.includes(extensionOf(safe))) return safe;
  return displayFileName(`${safe}${allowed[0]}`);
}

/**
 * Fügt vor der `.pdf`-Endung ein Suffix ein (z. B. „antrag_signiert.pdf“). Kürzt
 * ausschließlich den Stamm (nach Codepoints und UTF-8-Bytes) und stellt über
 * `canonicalUploadName` sicher, dass die `.pdf`-Endung immer erhalten bleibt.
 */
export function withPdfSuffix(filename: string, suffix: string): string {
  const dot = filename.toLowerCase().lastIndexOf(".pdf");
  const rawBase = dot > 0 ? filename.slice(0, dot) : filename;
  const tail = `_${suffix}.pdf`;
  const maxChars = Math.max(1, 180 - tail.length);
  const maxBytes = Math.max(1, 255 - Buffer.byteLength(tail, "utf8"));
  let base = "";
  for (const char of rawBase) {
    if (base.length + char.length > maxChars || Buffer.byteLength(base + char, "utf8") > maxBytes) break;
    base += char;
  }
  return canonicalUploadName(`${base.trim() || "dokument"}${tail}`, "application/pdf");
}

/**
 * Anzeigename eines benannten Slot-Anhangs: `<Antragsnummer>_<Label><ext>`
 * (z. B. „A03_2026_KÖT_Finanzantrag.pdf"). Die Endung folgt dem geprüften Typ
 * (`mime`, Ausweis kann PNG/JPG sein), ersatzweise einer harmlosen Endung des
 * Originals. Ohne Antrags-
 * nummer entfällt der Präfix (nur `<Label><ext>`). Für 'other' bleibt der
 * Originalname unverändert. Umlaute bleiben erhalten; nur pfad-/header-
 * unsichere Zeichen werden entschärft.
 */
export function slotFileName(
  kind: AttachmentKind,
  originalName: string,
  cardNumber: string | null,
  mime?: string,
): string {
  const label = SLOT_LABEL[kind];
  if (!label) return originalName; // 'other' unverändert
  const num = cardNumber?.trim();
  const base = num ? `${num}_${label}` : label;
  return `${base.replace(/[\\/\r\n"]+/g, "_")}${uploadExtension(originalName, mime)}`;
}

/**
 * Anzeigename einer nachgereichten Quittung: `<Antragsnummer>_Q<n><ext>`
 * (ohne Antragsnummer nur `Q<n>`). Die Endung folgt dem geprüften Typ bzw.
 * einer harmlosen Endung des Originals.
 */
export function receiptFileName(
  cardNumber: string | null,
  index: number,
  originalName: string,
  mime?: string,
): string {
  const num = cardNumber?.trim();
  const base = num ? `${num}_Q${index}` : `Q${index}`;
  return `${base.replace(/[\\/\r\n"]+/g, "_")}${uploadExtension(originalName, mime)}`;
}

/**
 * Nächste freie Q-Nummer aus den vorhandenen Quittungs-Dateinamen — Lücken
 * zuerst: löscht das Gremium z. B. Q2, bekommt die nächste neue Datei wieder Q2.
 * Bereits vorhandene Dateien werden NICHT umbenannt; nur Namen, die dem Schema
 * folgen, zählen für die Nummernvergabe.
 */
export function nextReceiptIndex(
  cardNumber: string | null,
  existingFilenames: string[],
): number {
  const num = cardNumber?.trim();
  const prefix = (num ? `${num}_Q` : "Q").replace(/[\\/\r\n"]+/g, "_");
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`^${escaped}(\\d+)(?:\\.[a-z0-9]+)?$`, "i");
  const used = new Set<number>();
  for (const f of existingFilenames) {
    const m = re.exec(f);
    if (m) used.add(Number(m[1]));
  }
  let n = 1;
  while (used.has(n)) n++;
  return n;
}

const EXT_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
};

/** MIME ermitteln (Browser-Typ, sonst Endung). */
export function resolveMime(file: File): string {
  if (file.type) return file.type;
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot).toLowerCase() : "";
  return EXT_MIME[ext] ?? "application/octet-stream";
}

// Antragsformular-Dokumente werden mit einer aus der (bereits whitelisted)
// ENDUNG abgeleiteten MIME gespeichert/ausgeliefert — NIE mit dem fälschbaren
// Browser-Typ. So kann z. B. keine als „x.png" getarnte SVG als image/svg+xml
// inline laufen (Stored-XSS). Unbekannt → octet-stream (Download).
const FORM_DOC_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
};

/** Sichere MIME für Antragsformular-Dokumente aus der Endung (nicht dem Browser). */
export function formDocMime(filename: string): string {
  return FORM_DOC_MIME[extensionOf(filename)] ?? "application/octet-stream";
}

/**
 * RFC-5987-konformer Content-Disposition-Wert. HTTP-Header-Werte sind Latin-1 —
 * ein Dateiname mit Nicht-ASCII (z. B. „Ö") lässt `new Response(...)` sonst
 * werfen (→ 500). Daher: reiner ASCII-Fallback (filename=) PLUS UTF-8-Variante
 * (filename*=), sodass Browser den korrekten Originalnamen anzeigen.
 */
export function contentDisposition(
  filename: string,
  type: "inline" | "attachment" = "attachment",
): string {
  const safe =
    filename
      .replace(BIDI_CONTROLS, "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .trim() || "datei";
  const ascii =
    safe
      .normalize("NFKD")
      .replace(/[^\x20-\x7E]/g, "") // alles außerhalb druckbarem ASCII raus
      .replace(/["\\]/g, "_")
      .trim() || "datei";
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

const INLINE_SAFE_MIME = new Set(["application/pdf", "image/png", "image/jpeg"]);

/**
 * Typ- und Disposition-Header für Dateidownloads: Nur PDF/PNG/JPEG werden inline
 * angezeigt; jeder andere gespeicherte Typ (etwa durch einen künftigen Fehler
 * gespeichertes HTML/SVG) wird als neutraler Download ausgeliefert.
 */
export function fileResponseHeaders(mime: string, filename: string): { "Content-Type": string; "Content-Disposition": string } {
  const inline = INLINE_SAFE_MIME.has(mime);
  return {
    "Content-Type": inline ? mime : "application/octet-stream",
    "Content-Disposition": contentDisposition(filename, inline ? "inline" : "attachment"),
  };
}

/** Upload validieren. Gibt Fehlermeldung zurück oder null. */
export function validateUpload(file: File, allowedMime: string[]): string | null {
  if (!file || file.size === 0) return "Keine Datei ausgewählt.";
  if (file.size > MAX_UPLOAD_BYTES)
    return `Datei zu groß (max. ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB).`;
  const mime = resolveMime(file);
  if (!allowedMime.includes(mime)) {
    return "Dateityp nicht erlaubt.";
  }
  return null;
}

const CONTENT_SNIFF_BYTES = 1024;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Grobe Inhaltsprüfung für Kartenanhänge: Die ersten Bytes müssen zum angegebenen
 * Typ passen (PDF-Kopf in den ersten 1 KiB, PNG-Signatur, JPEG-SOI). Kein Virenscan
 * und keine vollständige Formatprüfung; sie verhindert nur, dass z. B. HTML als
 * „PDF" gespeichert und später außerhalb von Orlina geöffnet wird.
 */
export function uploadContentError(bytes: Uint8Array, mime: string): string | null {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, CONTENT_SNIFF_BYTES));
  const matches =
    mime === "application/pdf" ? head.includes("%PDF-")
    : mime === "image/png" ? PNG_SIGNATURE.every((byte, index) => head[index] === byte)
    : mime === "image/jpeg" ? head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
    : true;
  return matches ? null : "Der Dateiinhalt passt nicht zum Dateityp.";
}

/** `validateUpload` plus Inhaltsprüfung der ersten Bytes (liest höchstens 1 KiB). */
export async function validateUploadContent(file: File, allowedMime: string[]): Promise<string | null> {
  const error = validateUpload(file, allowedMime);
  if (error) return error;
  return uploadContentError(new Uint8Array(await file.slice(0, CONTENT_SNIFF_BYTES).arrayBuffer()), resolveMime(file));
}

function sanitize(name: string): string {
  return name.replace(/[^\w.\- ]+/g, "_").slice(0, 120) || "datei";
}

/**
 * ANZEIGE-Name eines Uploads für die Datenbank — Eingangsbereinigung wie bei
 * allen freien Nutzertexten (`lib/text.ts`): Der Dateiname kommt bei
 * öffentlichen Uploads (Studierendenausweis der Leih-Anfrage, unterschriebener
 * Leihvertrag) direkt vom Client und kann NUL und andere Steuerzeichen
 * enthalten. NUL lehnt PostgreSQL ab — der Insert der Anhang-Zeile warf dann
 * einen von außen auslösbaren 500. Der DISK-Pfad war davon nie betroffen
 * (`sanitize` oben ist strenger); hier geht es nur um den gespeicherten
 * Anzeigenamen.
 */
export function displayFileName(raw: string): string {
  // Pfadtrenner nie im Anzeigenamen: ZIP, Nextcloud-Archiv und Downloads übernehmen ihn.
  const cleaned = sanitizeSingleLine(raw).replace(/[\\/]+/g, "_").trim() || "datei";
  if (Buffer.byteLength(cleaned) <= 255) return cleaned;

  // Keep a short, whitelisted extension while bounding database values and
  // Content-Disposition headers. Iterate by Unicode code point so surrogate
  // pairs are never split in the middle.
  const extension = extensionOf(cleaned);
  const base = extension ? cleaned.slice(0, -extension.length) : cleaned;
  const byteBudget = 255 - Buffer.byteLength(extension);
  let truncated = "";
  for (const char of base) {
    if (Buffer.byteLength(truncated + char) > byteBudget) break;
    truncated += char;
  }
  return `${truncated.trim() || "datei"}${extension}`;
}

/**
 * Absoluter Pfad einer gespeicherten Datei. Gespeicherte Pfade sind relativ zu
 * UPLOAD_DIR; ein Pfad, der (z. B. über „..“ oder NUL) aus dem Upload-Verzeichnis
 * herausführt, wird abgewiesen statt gelesen oder geschrieben.
 */
export function absPath(relPath: string): string {
  const root = resolve(env.UPLOAD_DIR);
  const full = typeof relPath === "string" && relPath && !relPath.includes("\0") ? resolve(join(root, relPath)) : "";
  if (!full.startsWith(root + sep)) throw new Error("Ungültiger Dateipfad.");
  return full;
}

/** Gespeicherte Datei inkl. SHA-256 der geschriebenen Bytes (für das Dateiprotokoll). */
export type StoredFile = { relPath: string; filename: string; mime: string; size: number; sha256: string };
const sha256Of = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

/** Datei eines Antrags speichern; gibt relativen Pfad + Metadaten zurück. */
export async function saveAntragFile(
  cardId: number,
  file: File,
): Promise<StoredFile> {
  const buf = Buffer.from(await file.arrayBuffer());
  const rel = join(
    "cards",
    String(cardId),
    `${randomUUID()}-${sanitize(file.name)}`,
  );
  const abs = absPath(rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buf, { flag: "wx" });
  const mime = resolveMime(file);
  return {
    relPath: rel,
    filename: canonicalUploadName(displayFileName(file.name), mime),
    mime,
    size: buf.length,
    sha256: sha256Of(buf),
  };
}

/** Generischer Datei-Upload in ein Unterverzeichnis (z. B. „form-documents"). */
export async function saveNamedFile(
  subdir: string,
  file: File,
): Promise<StoredFile> {
  const buf = Buffer.from(await file.arrayBuffer());
  const rel = join(subdir, `${randomUUID()}-${sanitize(file.name)}`);
  const abs = absPath(rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buf);
  const mime = resolveMime(file);
  return {
    relPath: rel,
    // PDF/PNG/JPEG erhalten wie Kartenanhänge eine zum Typ passende Endung.
    filename: canonicalUploadName(displayFileName(file.name), mime),
    mime,
    size: buf.length,
    sha256: sha256Of(buf),
  };
}

/** Wie saveNamedFile, aber für bereits aufbereitete Bytes (z. B. signiertes PDF). */
export async function saveNamedBuffer(
  subdir: string,
  filename: string,
  buf: Buffer,
  mime: string,
): Promise<StoredFile> {
  const rel = join(subdir, `${randomUUID()}-${sanitize(filename)}`);
  const abs = absPath(rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buf);
  return { relPath: rel, filename, mime, size: buf.length, sha256: sha256Of(buf) };
}

/** Wie saveAntragFile, aber für bereits aufbereitete Bytes (z. B. signiertes PDF). */
export async function saveAntragBuffer(
  cardId: number,
  filename: string,
  buf: Buffer,
  mime: string,
): Promise<StoredFile> {
  const rel = join(
    "cards",
    String(cardId),
    `${randomUUID()}-${sanitize(filename)}`,
  );
  const abs = absPath(rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, buf);
  return { relPath: rel, filename, mime, size: buf.length, sha256: sha256Of(buf) };
}

export async function deleteStoredFile(relPath: string): Promise<void> {
  try {
    await unlink(absPath(relPath));
  } catch {
    // Datei evtl. schon weg — ignorieren.
  }
}
