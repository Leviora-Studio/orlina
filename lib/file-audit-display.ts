// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Reine Anzeige-Helfer für das Dateiprotokoll (ohne DB-/Node-Imports), damit
// Server- und Client-Komponenten sie gleichermaßen verwenden können.

import { ATTACHMENT_KIND_LABELS, type AttachmentKind } from "@/lib/constants";
import { INVENTORY_ATTACHMENT_LABELS, type InventoryAttachmentKind } from "@/lib/inventory-attachment-kinds";

export const FILE_AUDIT_ACTIONS = [
  "upload", "replace", "trash", "restore", "purge", "delete", "rename", "move", "rename_move", "folder_create",
  "edit_new", "edit_replace", "sign_new", "sign_replace", "instruction_create",
  "decision_create", "decision_replace", "generate", "reclassify",
] as const;
export type FileAuditAction = (typeof FILE_AUDIT_ACTIONS)[number];

export const FILE_AUDIT_ACTION_LABELS: Record<FileAuditAction, string> = {
  upload: "Datei hochgeladen",
  replace: "Datei ersetzt",
  trash: "In den Papierkorb verschoben",
  restore: "Aus dem Papierkorb wiederhergestellt",
  purge: "Endgültig gelöscht",
  delete: "Datei gelöscht",
  rename: "Datei umbenannt",
  move: "Datei verschoben",
  rename_move: "Datei umbenannt und verschoben",
  folder_create: "Ordner erstellt",
  edit_new: "PDF bearbeitet (neue Datei)",
  edit_replace: "PDF bearbeitet (Original ersetzt)",
  sign_new: "PDF signiert (neue Datei)",
  sign_replace: "PDF signiert (Original ersetzt)",
  instruction_create: "Anweisung erstellt",
  decision_create: "Antragsbescheid erstellt",
  decision_replace: "Antragsbescheid ersetzt",
  generate: "Antrags-PDF erzeugt",
  reclassify: "Als frühere Fassung abgelegt",
};

/** Text, wenn die Prüfsumme nicht ermittelt werden konnte (z. B. Datei unlesbar). */
export const SHA_UNKNOWN = "nicht ermittelbar";

const BYTES = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });

/** Dateigröße in deutscher Schreibweise (z. B. „1,2 MB"). */
export function formatFileSize(size: number | null | undefined): string {
  if (size == null || !Number.isFinite(size) || size < 0) return "unbekannt";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${BYTES.format(size / 1024)} KB`;
  return `${BYTES.format(size / 1024 / 1024)} MB`;
}

/** Bereich eines Kartenanhangs (Slot bzw. Zweck), z. B. „Finanzantrag" oder „Quittung". */
export function cardFileAreaLabel(kind: string | null | undefined, uploadPurpose?: string | null): string {
  if (!kind) return "Datei";
  if (kind === "other" && uploadPurpose === "receipt") return "Quittung";
  if (kind === "other" && uploadPurpose === "instruction") return "Anweisung";
  return ATTACHMENT_KIND_LABELS[kind as AttachmentKind] ?? kind;
}

export function inventoryFileAreaLabel(kind: string | null | undefined): string {
  if (!kind) return "Datei";
  return INVENTORY_ATTACHMENT_LABELS[kind as InventoryAttachmentKind] ?? kind;
}

/** Kurzbeschreibung für den lesbaren Aktivitätsverlauf: „Name.pdf (Finanzantrag, 1,2 MB)". */
export function describeCardFile(file: { filename: string; kind: string; uploadPurpose?: string | null; size?: number | null }): string {
  return `${file.filename} (${cardFileAreaLabel(file.kind, file.uploadPurpose)}, ${formatFileSize(file.size)})`;
}

/** Ausgabezeile des Dateiprotokolls — ohne Speicherpfade oder interne Daten. */
export type FileAuditView = {
  id: number;
  createdAt: Date;
  action: string;
  actor: string;
  hidden: boolean;
  filename: string | null;
  area: string | null;
  folder: string | null;
  size: string | null;
  mime: string | null;
  sha256: string;
  lines: string[];
};

type AuditRowLike = {
  id: number; createdAt: Date; action: string; actorKind: string; actorName: string | null;
  fileTable: string; fileId: number | null; filename: string | null; kind: string | null; uploadPurpose: string | null;
  folderName: string | null; size: number | null; mime: string | null; sha256: string | null; details: Record<string, unknown>;
};

const SOURCE_LABELS: Record<string, string> = { web: "Weboberfläche", api: "REST-API", mcp: "MCP", public: "Öffentlicher Status-Link", portal: "Antragsportal", system: "Automatisch" };
const str = (value: unknown) => typeof value === "string" ? value : value == null ? null : String(value);
const sha = (value: unknown) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : SHA_UNKNOWN;
const folderLabel = (value: unknown) => {
  if (value == null) return "Hauptordner";
  const name = str((value as { name?: unknown }).name);
  return name ?? "Ordner (nicht mehr vorhanden)";
};

/** Dateibereiche einer Karte, deren Dateien in Ordnern liegen können. */
const FOLDER_FILE_AREAS: { kind: string; uploadPurpose: string | null }[] = [
  { kind: "other", uploadPurpose: null }, { kind: "other", uploadPurpose: "receipt" },
  { kind: "finance_request", uploadPurpose: null }, { kind: "annex_a", uploadPurpose: null },
  { kind: "annex_b", uploadPurpose: null }, { kind: "student_card", uploadPurpose: null },
];

/**
 * Projektion für die Anzeige. `isVisible` entscheidet anhand von Art/Zweck, ob
 * das Dateifeld aktuell sichtbar ist; ausgeblendete Felder zeigen nur einen
 * allgemeinen Text ohne Dateinamen, Größe, Prüfsumme oder Vorher-Werte.
 */
export function projectFileAudit(row: AuditRowLike, options: { isVisible: (file: { kind: string; uploadPurpose: string | null; fileTable: string }) => boolean; publicActor: string }): FileAuditView {
  const action = FILE_AUDIT_ACTION_LABELS[row.action as FileAuditAction] ?? row.action;
  const actor = row.actorKind === "public" ? options.publicActor : row.actorKind === "system" ? "System" : row.actorName ?? "Nicht mehr verfügbar";
  const base = { id: row.id, createdAt: row.createdAt, action, actor };
  if (row.action === "folder_create") {
    // Ordnernamen nur, wenn mindestens ein Dateibereich der Karte sichtbar ist.
    const anyArea = FOLDER_FILE_AREAS.some((area) => options.isVisible({ ...area, fileTable: row.fileTable }));
    return anyArea
      ? { ...base, hidden: false, filename: null, area: null, folder: row.folderName, size: null, mime: null, sha256: "", lines: [] }
      : { ...base, hidden: true, filename: null, area: null, folder: null, size: null, mime: null, sha256: "", lines: ["Ordner in einem ausgeblendeten Feld."] };
  }
  const hidden = row.kind != null && !options.isVisible({ kind: row.kind, uploadPurpose: row.uploadPurpose, fileTable: row.fileTable });
  if (hidden) return { ...base, hidden: true, filename: null, area: null, folder: null, size: null, mime: null, sha256: "", lines: ["Datei in einem ausgeblendeten Feld."] };
  const d = row.details ?? {};
  const lines: string[] = [];
  const before = Array.isArray(d.before) ? d.before : d.before ? [d.before] : [];
  // Vorher-/Quelldateien können zu einem anderen (inzwischen ausgeblendeten) Feld
  // gehören: eigene Art prüfen, sonst die Art der Zeile.
  const fieldVisible = (file: Record<string, unknown>) => options.isVisible({
    kind: typeof file.kind === "string" ? file.kind : row.kind ?? "other",
    uploadPurpose: typeof file.kind === "string" ? str(file.uploadPurpose) : row.uploadPurpose,
    fileTable: row.fileTable,
  });
  for (const entry of before as Record<string, unknown>[]) {
    if (!fieldVisible(entry)) { lines.push("Vorher: Datei in einem ausgeblendeten Feld"); continue; }
    const parts = [entry.filename ? `Vorher: ${str(entry.filename)}` : "Vorher", entry.size != null ? formatFileSize(Number(entry.size)) : null, `SHA-256 ${sha(entry.sha256)}`].filter(Boolean);
    lines.push(parts.join(" · ") + (entry.finallyDeleted ? " (endgültig gelöscht)" : entry.trashEntryId ? " (im Papierkorb)" : ""));
  }
  if (d.filenameBefore != null) lines.push(`Umbenannt: ${str(d.filenameBefore)} → ${str(d.filenameAfter)}`);
  if ("folderBefore" in d || "folderAfter" in d) lines.push(`Verschoben: ${folderLabel(d.folderBefore)} → ${folderLabel(d.folderAfter)}`);
  if (d.kindBefore != null) lines.push(fieldVisible({ kind: str(d.kindBefore) ?? "other" })
    ? `Bereich: ${cardFileAreaLabel(str(d.kindBefore))} → ${cardFileAreaLabel(str(d.kindAfter))}`
    : `Bereich: ausgeblendetes Feld → ${cardFileAreaLabel(str(d.kindAfter))}`);
  if (d.originalFilename != null) lines.push(`Ursprünglicher Dateiname: ${str(d.originalFilename)}`);
  const sourceFile = d.sourceFile as Record<string, unknown> | undefined;
  if (sourceFile?.filename != null) {
    // Ältere Zeilen ohne Quellart: Dateiname nur zeigen, wenn die Quelle bekannt sichtbar ist.
    const known = typeof sourceFile.kind === "string";
    lines.push(known && fieldVisible(sourceFile) ? `Quelle: ${str(sourceFile.filename)}` : "Quelle: Datei in einem ausgeblendeten Feld");
  }
  if (d.reason != null) lines.push(`Anlass: ${str(d.reason)}`);
  if (d.note != null) lines.push(str(d.note) as string);
  if (d.loanProvision != null) lines.push(str(d.loanProvision) as string);
  if (d.publicContract != null) lines.push(str(d.publicContract) as string);
  if (d.trigger === "expiry") lines.push("Aufbewahrungsfrist von 30 Tagen abgelaufen (täglicher Lauf)");
  if (d.signed === true) lines.push("Mit Signatur");
  if (d.sealed === false) lines.push("Ohne Siegel erzeugt");
  if (d.source != null && SOURCE_LABELS[String(d.source)]) lines.push(`Weg: ${SOURCE_LABELS[String(d.source)]}`);
  return {
    ...base, hidden: false, filename: row.filename, area: row.fileTable === "inventory_attachments" ? inventoryFileAreaLabel(row.kind) : cardFileAreaLabel(row.kind, row.uploadPurpose),
    folder: row.fileTable === "attachments" ? row.folderName ?? "Hauptordner" : null, size: row.size == null ? null : formatFileSize(row.size), mime: row.mime, sha256: sha(row.sha256), lines,
  };
}
