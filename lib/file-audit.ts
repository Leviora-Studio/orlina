// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Unveränderliches Dateiprotokoll (Migration 0129). Jede Änderung an Karten- oder
// Inventaranhängen schreibt hierüber GENAU EINE Zeile — in derselben Transaktion
// wie die Datei-Änderung selbst (Rollback ⇒ keine Zeile). UPDATE/DELETE weist die
// Datenbank ab. Die Tabelle wird nie über REST/MCP ausgegeben.

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { and, asc, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { PoolClient } from "pg";
import { db } from "@/lib/db";
import { fileAuditLog, type FileAuditLogRow } from "@/lib/db/schema";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { absPath } from "@/lib/attachments";
import { projectFileAudit, type FileAuditAction, type FileAuditView } from "@/lib/file-audit-display";

export type { FileAuditAction } from "@/lib/file-audit-display";

/** Drizzle-Transaktion (oder db) bzw. ein pg-Client innerhalb von BEGIN … COMMIT. */
type DrizzleExecutor = { execute: (query: SQL) => Promise<unknown> };
export type FileAuditExecutor = DrizzleExecutor | PoolClient;

export type FileActor = { kind: "user"; userId: number } | { kind: "system" } | { kind: "public" };
export const userActor = (userId: number | null | undefined): FileActor => userId == null ? { kind: "system" } : { kind: "user", userId };
export const SYSTEM_ACTOR: FileActor = { kind: "system" };
export const PUBLIC_ACTOR: FileActor = { kind: "public" };

export type FileAuditEvent = {
  action: FileAuditAction;
  actor: FileActor;
  cardId?: number | null;
  itemId?: number | null;
  loanId?: number | null;
  /** Wird sonst aus Karte bzw. Gegenstand abgeleitet. */
  boardId?: number | null;
  /** Schnappschuss, falls die Karte nicht mehr existiert (sonst aus der Karte). */
  cardLabel?: string | null;
  cardNumber?: string | null;
  fileTable?: "attachments" | "inventory_attachments";
  fileId?: number | null;
  filename?: string | null;
  kind?: string | null;
  uploadPurpose?: string | null;
  folderId?: number | null;
  /** Ohne Angabe aus `attachment_folders` ermittelt. */
  folderName?: string | null;
  size?: number | null;
  mime?: string | null;
  /** null = nicht ermittelbar. */
  sha256?: string | null;
  storagePath?: string | null;
  /** Vorher/Nachher-Werte und Zusatzangaben (Quelle, Grund, …). */
  details?: Record<string, unknown>;
};

const dialect = new PgDialect();
const SHA_RE = /^[0-9a-f]{64}$/;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** SHA-256 einer gespeicherten Datei; null statt Fehler, wenn sie nicht lesbar ist. */
export async function sha256OfStoredFile(relPath: string | null | undefined): Promise<string | null> {
  if (!relPath) return null;
  try {
    const hash = createHash("sha256");
    await new Promise<void>((resolve, reject) => {
      const stream = createReadStream(absPath(relPath));
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve());
    });
    return hash.digest("hex");
  } catch {
    return null;
  }
}

/** Führt eine Abfrage über Drizzle-Transaktion oder pg-Client aus. */
export async function runAuditQuery(exec: FileAuditExecutor, query: SQL): Promise<Record<string, unknown>[]> {
  return run(exec, query);
}

async function run(exec: FileAuditExecutor, query: SQL): Promise<Record<string, unknown>[]> {
  if ("execute" in exec && typeof exec.execute === "function") {
    const result = await (exec as DrizzleExecutor).execute(query) as { rows?: Record<string, unknown>[] };
    return result.rows ?? [];
  }
  const compiled = dialect.sqlToQuery(query);
  return (await (exec as PoolClient).query(compiled.sql, compiled.params as unknown[])).rows;
}

type FileTable = "attachments" | "inventory_attachments";
/** Vorab ermittelte Prüfsummen je Datei und Speicherpfad (siehe `prehashStoredFiles`). */
export type FileHashes = ReadonlyMap<string, string | null>;
const hashKey = (fileTable: FileTable, fileId: number, path: string) => `${fileTable}:${fileId}:${path}`;

async function loggedSha(exec: FileAuditExecutor, fileTable: FileTable, fileId: number, storagePath: string): Promise<string | null> {
  const rows = await run(exec, sql`select sha256 from file_audit_log where file_table=${fileTable} and file_id=${fileId}::int and storage_path=${storagePath} and sha256 is not null order by id desc limit 1`);
  const value = rows[0]?.sha256;
  return typeof value === "string" && SHA_RE.test(value) ? value : null;
}

/**
 * VOR jeder Transaktion/Sperre aufrufen: zuletzt protokollierte Prüfsumme je
 * Datei, sonst von der Platte berechnet (Altbestand vor Migration 0129). Wirft
 * nie; unlesbare Dateien ergeben null („nicht ermittelbar").
 */
export async function prehashStoredFiles(files: readonly { fileTable: FileTable; fileId: number; path: string | null | undefined }[]): Promise<FileHashes> {
  const hashes = new Map<string, string | null>();
  for (const file of files) {
    if (!file.path) continue;
    const key = hashKey(file.fileTable, file.fileId, file.path);
    if (hashes.has(key)) continue;
    hashes.set(key, await loggedSha(db, file.fileTable, file.fileId, file.path) ?? await sha256OfStoredFile(file.path));
  }
  return hashes;
}

/** Einzelne Datei; wie `prehashStoredFiles` nur VOR Transaktion/Sperre aufrufen. */
export async function prehashStoredFile(fileTable: FileTable, fileId: number, path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  return (await prehashStoredFiles([{ fileTable, fileId, path }])).get(hashKey(fileTable, fileId, path)) ?? null;
}

/**
 * Prüfsumme der aktuellen Bytes einer Datei INNERHALB einer Transaktion, ohne
 * Dateizugriff: zuletzt protokollierter Wert für genau diesen Speicherpfad,
 * sonst der vorab (`prehashStoredFiles`) für denselben Pfad ermittelte Wert.
 * Hat sich der Pfad seitdem geändert, ergibt sich null („nicht ermittelbar").
 */
export async function knownFileSha(exec: FileAuditExecutor, fileTable: FileTable, fileId: number, storagePath: string | null | undefined, hashes?: FileHashes): Promise<string | null> {
  if (!storagePath) return null;
  return await loggedSha(exec, fileTable, fileId, storagePath) ?? hashes?.get(hashKey(fileTable, fileId, storagePath)) ?? null;
}

type AttachmentLike = { id: number; cardId: number; kind: string; uploadPurpose?: string | null; folderId?: number | null; filename: string; path: string; mime: string; size: number };
type InventoryAttachmentLike = { id: number; itemId: number; loanId?: number | null; kind: string; filename: string; path: string; mime: string; size: number };

/** Gemeinsame Felder eines Kartenanhangs für ein Protokollereignis. */
export function cardFileFields(file: AttachmentLike): Pick<FileAuditEvent, "cardId" | "fileTable" | "fileId" | "filename" | "kind" | "uploadPurpose" | "folderId" | "size" | "mime" | "storagePath"> {
  return { cardId: file.cardId, fileTable: "attachments", fileId: file.id, filename: file.filename, kind: file.kind, uploadPurpose: file.uploadPurpose ?? null, folderId: file.folderId ?? null, size: file.size, mime: file.mime, storagePath: file.path };
}

export function inventoryFileFields(file: InventoryAttachmentLike): Pick<FileAuditEvent, "itemId" | "loanId" | "fileTable" | "fileId" | "filename" | "kind" | "size" | "mime" | "storagePath"> {
  return { itemId: file.itemId, loanId: file.loanId ?? null, fileTable: "inventory_attachments", fileId: file.id, filename: file.filename, kind: file.kind, size: file.size, mime: file.mime, storagePath: file.path };
}

/**
 * Schreibt genau eine Protokollzeile. MUSS innerhalb der Transaktion der
 * Datei-Änderung aufgerufen werden. Karte/Gegenstand werden nur referenziert,
 * solange sie existieren; Datei-, Vorgangs- und Nutzer-ID bleiben einfache Zahlen.
 */
export async function logFileEvent(exec: FileAuditExecutor, event: FileAuditEvent): Promise<void> {
  const fileTable = event.fileTable ?? (event.itemId != null ? "inventory_attachments" : "attachments");
  const actorUserId = event.actor.kind === "user" ? event.actor.userId : null;
  const sha = event.sha256 && SHA_RE.test(event.sha256) ? event.sha256 : null;
  const cardId = event.cardId ?? null, itemId = event.itemId ?? null, folderId = event.folderId ?? null;
  // card_ref/item_ref und die Beschriftungen sind Schnappschüsse: Sie bleiben
  // erhalten, wenn Karte bzw. Gegenstand später endgültig gelöscht werden.
  await run(exec, sql`insert into file_audit_log(card_id,card_ref,card_label,card_number,item_id,item_ref,item_label,loan_id,board_id,inventory_board_id,file_table,file_id,action,actor_kind,actor_user_id,actor_name,filename,kind,upload_purpose,folder_id,folder_name,size,mime,sha256,storage_path,details)
    select (select id from cards where id=${cardId}::int), ${cardId}::int,
      coalesce((select title from cards where id=${cardId}::int),${event.cardLabel ?? null}::text),
      coalesce((select number from cards where id=${cardId}::int),${event.cardNumber ?? null}::text),
      (select id from inventory_items where id=${itemId}::int), ${itemId}::int,
      (select name from inventory_items where id=${itemId}::int),
      ${event.loanId ?? null}::int,
      coalesce(${event.boardId ?? null}::int,(select board_id from cards where id=${cardId}::int)),
      (select board_id from inventory_items where id=${itemId}::int),
      ${fileTable}, ${event.fileId ?? null}::int, ${event.action}, ${event.actor.kind}, ${actorUserId}::int,
      (select coalesce(nullif(name,''),username) from users where id=${actorUserId}::int),
      ${event.filename ?? null}, ${event.kind ?? null}, ${event.uploadPurpose ?? null}, ${folderId}::int,
      coalesce(${event.folderName ?? null}::text,(select name from attachment_folders where id=${folderId}::int and card_id=${cardId}::int)),
      ${event.size ?? null}::bigint, ${event.mime ?? null}, ${sha}, ${event.storagePath ?? null}, ${JSON.stringify(event.details ?? {})}::jsonb`);
}

const cardVisibility = (visibleFields: ReadonlySet<string>) => (file: { kind: string; uploadPurpose: string | null; fileTable: string }) =>
  file.fileTable !== "attachments" || isCardAttachmentVisible(file, visibleFields);

/**
 * Anzeige des Dateiprotokolls einer Karte (neueste zuerst). Aufrufer prüfen
 * vorher den Board-Lesezugriff; ausgeblendete Dateifelder erscheinen nur allgemein.
 */
export async function cardFileAuditView(cardId: number, visibleFields: ReadonlySet<string>): Promise<FileAuditView[]> {
  const rows = await db.select().from(fileAuditLog).where(eq(fileAuditLog.cardId, cardId)).orderBy(desc(fileAuditLog.createdAt), desc(fileAuditLog.id));
  return rows.map((row) => projectFileAudit(row, { publicActor: "Antragsteller (öffentlich)", isVisible: cardVisibility(visibleFields) }));
}

/** Protokoll einer endgültig gelöschten Karte bzw. eines gelöschten Gegenstands. */
export type DeletedFileAuditGroup = { ref: number | null; label: string; entries: FileAuditView[] };

function groupByRef(rows: FileAuditLogRow[], ref: (row: FileAuditLogRow) => number | null, label: (row: FileAuditLogRow) => string | null, fallback: string, project: (row: FileAuditLogRow) => FileAuditView): DeletedFileAuditGroup[] {
  const groups = new Map<string, DeletedFileAuditGroup>();
  for (const row of rows) {
    const id = ref(row), key = String(id);
    const group = groups.get(key) ?? { ref: id, label: "", entries: [] };
    if (!group.label && label(row)) group.label = label(row)!;
    group.entries.push(project(row));
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({ ...group, label: group.label || fallback }));
}

/**
 * Dateiprotokoll endgültig gelöschter Karten eines Boards (die Karte ist weg,
 * ihre Zeilen bleiben). Aufrufer prüfen den Board-Lesezugriff; die heutige
 * Feldsichtbarkeit des Boards gilt auch hier.
 */
export async function deletedCardsFileAuditView(boardId: number, visibleFields: ReadonlySet<string>): Promise<DeletedFileAuditGroup[]> {
  const rows = await db.select().from(fileAuditLog)
    .where(and(eq(fileAuditLog.boardId, boardId), isNull(fileAuditLog.cardId), isNull(fileAuditLog.itemId), isNull(fileAuditLog.inventoryBoardId)))
    .orderBy(desc(fileAuditLog.createdAt), desc(fileAuditLog.id));
  const showNumber = visibleFields.has("number");
  return groupByRef(rows, (row) => row.cardRef, (row) => row.cardLabel && (showNumber && row.cardNumber ? `${row.cardNumber} · ${row.cardLabel}` : row.cardLabel), "Gelöschte Karte",
    (row) => projectFileAudit(row, { publicActor: "Antragsteller (öffentlich)", isVisible: cardVisibility(visibleFields) }));
}

/**
 * Dateiprotokoll eines Gegenstands (Inventaranhänge sowie Dateien der
 * Tracking-Karten seiner Leihvorgänge, auch nachdem diese Karten gelöscht
 * wurden). Aufrufer prüfen den Inventar-Lesezugriff.
 */
export async function inventoryFileAuditView(itemId: number): Promise<FileAuditView[]> {
  const rows = await db.select().from(fileAuditLog).where(or(
    eq(fileAuditLog.itemId, itemId),
    and(isNull(fileAuditLog.cardId), isNull(fileAuditLog.itemId), isNull(fileAuditLog.inventoryBoardId),
      sql`${fileAuditLog.cardRef} in (select card_ref from file_audit_log where item_id=${itemId}::int and file_table='attachments' and card_ref is not null)`),
  )).orderBy(desc(fileAuditLog.createdAt), desc(fileAuditLog.id));
  return rows.map((row) => projectFileAudit(row, { publicActor: "Entleiher (öffentlich)", isVisible: () => true }));
}

/** Dateiprotokoll gelöschter Gegenstände eines Inventars. Aufrufer prüfen den Inventar-Lesezugriff. */
export async function deletedItemsFileAuditView(inventoryBoardId: number): Promise<DeletedFileAuditGroup[]> {
  const rows = await db.select().from(fileAuditLog)
    .where(and(eq(fileAuditLog.inventoryBoardId, inventoryBoardId), isNull(fileAuditLog.itemId)))
    .orderBy(desc(fileAuditLog.createdAt), desc(fileAuditLog.id));
  return groupByRef(rows, (row) => row.itemRef, (row) => row.itemLabel, "Gelöschter Gegenstand",
    (row) => projectFileAudit(row, { publicActor: "Entleiher (öffentlich)", isVisible: () => true }));
}

/** Für Tests/Diagnose: alle Zeilen eines Dateieintrags in Reihenfolge. */
export async function fileAuditTrail(fileTable: "attachments" | "inventory_attachments", fileId: number): Promise<FileAuditLogRow[]> {
  return db.select().from(fileAuditLog).where(and(eq(fileAuditLog.fileTable, fileTable), eq(fileAuditLog.fileId, fileId))).orderBy(asc(fileAuditLog.id));
}
