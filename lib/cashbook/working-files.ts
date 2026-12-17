// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
/**
 * Bearbeitungshilfen: frei hochgeladene Arbeitsdateien oder Links (z. B. ein
 * interner Nextcloud-Dateilink) eines Kassenbuchvorgangs, damit zweite Unterschrift und Bürokraft den
 * Vorgang besser nachvollziehen können. Ausdrücklich KEINE offiziellen
 * Unterlagen: Sie liegen getrennt von `cashbook_entries.files` und tauchen weder
 * im ZIP, in Reports, im Buchungsbeleg noch in der Nextcloud-Archivierung auf.
 */
import { and, asc, count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { isDbId } from "@/lib/db-id";
import { cashbooks, cashbookWorkingFiles, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { deleteStoredFile, displayFileName, saveNamedBuffer, uploadContentError } from "@/lib/attachments";
import { deleteConfirmationError } from "@/lib/confirmation";
import { sanitizeSingleLine } from "@/lib/text";
import { liveCashbookActor, lockEntryInBook, requireCashbookEntry } from "./access";
import { activity } from "./service";
import { MAX_WORKING_FILES, WORKING_FILE_ACCEPT, WORKING_FILE_TYPES } from "./working-file-types";

export { WORKING_FILE_TYPES, WORKING_FILE_ACCEPT, MAX_WORKING_FILES };

type Permission = Awaited<ReturnType<typeof requireCashbookEntry>>["permission"];
const writer = (permission: Permission) => permission === "manage" || permission === "write";

/** Hochladen dürfen Schreibberechtigte und die Bürokraft (bei gebuchten Vorgängen), nicht in gesperrten Kassenbüchern. */
export function canAddWorkingFiles(permission: Permission, closed: boolean) {
  return !closed && (writer(permission) || permission === "office");
}
/** Löschen dürfen Schreibberechtigte sowie die hochladende Person selbst. */
export function canRemoveWorkingFile(permission: Permission, closed: boolean, userId: number, uploadedBy: number | null) {
  return canAddWorkingFiles(permission, closed) && (writer(permission) || uploadedBy === userId);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Holds the cashbook (FOR SHARE) so it cannot be moved to the recycle bin or closed meanwhile. */
async function lockLiveBook(tx: Tx, bookId: number) {
  const [book] = await tx.select({ id: cashbooks.id }).from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, bookId))).for("share");
  if (!book) throw new Error("Kassenbuch nicht verfügbar.");
}

export async function listWorkingFiles(entryId: number) {
  return db.select().from(cashbookWorkingFiles).where(eq(cashbookWorkingFiles.entryId, entryId)).orderBy(asc(cashbookWorkingFiles.id));
}

function typeOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? undefined : WORKING_FILE_TYPES[name.slice(dot).toLowerCase()];
}

export async function addWorkingFile(user: User, entryId: number, file: File) {
  const { entry, book, permission } = await requireCashbookEntry(user, entryId);
  if (!canAddWorkingFiles(permission, !!book.closedAt)) throw new Error("Du darfst hier keine Bearbeitungshilfen hochladen.");
  if (!file || file.size === 0) throw new Error("Bitte eine Datei auswählen.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`Datei zu groß (max. ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB).`);
  const filename = displayFileName(file.name);
  const mime = typeOf(filename);
  if (!mime) throw new Error("Dateityp nicht erlaubt. Erlaubt sind Tabellen, Textdokumente, PDF und Bilder.");
  const bytes = Buffer.from(await file.arrayBuffer());
  // PDF/PNG/JPEG: content must match the extension (like every other upload).
  const invalid = uploadContentError(bytes, mime);
  if (invalid) throw new Error(invalid);
  // Dateioperation außerhalb der Datenbanksperren.
  const saved = await saveNamedBuffer(`cashbooks/${book.id}/${entry.id}/working`, filename, bytes, mime);
  try {
    await db.transaction(async (tx) => {
      // Lock order as everywhere: cashbook (no trash/close meanwhile), then entry.
      await lockLiveBook(tx, book.id);
      // The entry must still belong to this book (year carry-over moves undated entries).
      await lockEntryInBook(tx, entry.id, book.id);
      const live = await requireCashbookEntry(await liveCashbookActor(tx, user), entry.id, tx);
      if (!canAddWorkingFiles(live.permission, !!live.book.closedAt)) throw new Error("Du darfst hier keine Bearbeitungshilfen hochladen.");
      const [{ total }] = await tx.select({ total: count() }).from(cashbookWorkingFiles).where(eq(cashbookWorkingFiles.entryId, entry.id));
      if (total >= MAX_WORKING_FILES) throw new Error(`Höchstens ${MAX_WORKING_FILES} Bearbeitungshilfen je Vorgang.`);
      await tx.insert(cashbookWorkingFiles).values({ entryId: entry.id, filename, path: saved.relPath, mime, size: saved.size, sha256: saved.sha256, uploadedBy: user.id });
      await activity(tx, user, live.book.id, entry.id, "working_file_added", { filename, sha256: saved.sha256 });
    });
  } catch (error) {
    await deleteStoredFile(saved.relPath);
    throw error;
  }
}

export const MAX_WORKING_LINK_LENGTH = 2000;

/** Nur http(s)-Links ohne Zugangsdaten; gibt die normalisierte Adresse zurück. */
export function parseWorkingLink(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) throw new Error("Bitte einen Link angeben.");
  if (value.length > MAX_WORKING_LINK_LENGTH) throw new Error(`Link zu lang (max. ${MAX_WORKING_LINK_LENGTH} Zeichen).`);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Bitte einen vollständigen Link angeben, z. B. https://cloud.example.org/f/123."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Nur Links mit http:// oder https:// sind erlaubt.");
  if (url.username || url.password) throw new Error("Der Link darf keine Zugangsdaten enthalten.");
  if (!url.hostname) throw new Error("Bitte einen vollständigen Link angeben.");
  const href = url.href;
  if (href.length > MAX_WORKING_LINK_LENGTH) throw new Error(`Link zu lang (max. ${MAX_WORKING_LINK_LENGTH} Zeichen).`);
  return href;
}

/** Bezeichnung eines Links: eingegeben oder aus Dateiname bzw. Host abgeleitet. */
function linkLabel(raw: unknown, href: string) {
  const given = sanitizeSingleLine(raw).slice(0, 255);
  if (given) return given;
  const url = new URL(href);
  const last = url.pathname.split("/").filter(Boolean).pop();
  let name = "";
  try { name = last ? decodeURIComponent(last) : ""; } catch { name = last ?? ""; }
  return sanitizeSingleLine(name.includes(".") ? name : url.hostname).slice(0, 255) || url.hostname;
}

export async function addWorkingLink(user: User, entryId: number, rawUrl: unknown, rawLabel: unknown) {
  const { entry, book, permission } = await requireCashbookEntry(user, entryId);
  if (!canAddWorkingFiles(permission, !!book.closedAt)) throw new Error("Du darfst hier keine Bearbeitungshilfen hinzufügen.");
  const url = parseWorkingLink(rawUrl);
  const filename = linkLabel(rawLabel, url);
  await db.transaction(async (tx) => {
    await lockLiveBook(tx, book.id);
    await lockEntryInBook(tx, entry.id, book.id);
    const live = await requireCashbookEntry(await liveCashbookActor(tx, user), entry.id, tx);
    if (!canAddWorkingFiles(live.permission, !!live.book.closedAt)) throw new Error("Du darfst hier keine Bearbeitungshilfen hinzufügen.");
    const [{ total }] = await tx.select({ total: count() }).from(cashbookWorkingFiles).where(eq(cashbookWorkingFiles.entryId, entry.id));
    if (total >= MAX_WORKING_FILES) throw new Error(`Höchstens ${MAX_WORKING_FILES} Bearbeitungshilfen je Vorgang.`);
    await tx.insert(cashbookWorkingFiles).values({ entryId: entry.id, filename, url, uploadedBy: user.id });
    await activity(tx, user, live.book.id, entry.id, "working_link_added", { label: filename, url });
  });
}

export async function removeWorkingFile(user: User, entryId: number, fileId: number, confirmation: unknown) {
  const invalid = deleteConfirmationError(confirmation);
  if (invalid) throw new Error(invalid.error);
  // Parent first: without access to the entry, nothing about its files is revealed.
  const parent = await requireCashbookEntry(user, entryId);
  if (!isDbId(fileId)) throw new Error("Datei nicht mehr vorhanden.");
  const path = await db.transaction(async (tx) => {
    await lockLiveBook(tx, parent.book.id);
    await lockEntryInBook(tx, entryId, parent.book.id);
    const [row] = await tx.select().from(cashbookWorkingFiles).where(and(eq(cashbookWorkingFiles.id, fileId), eq(cashbookWorkingFiles.entryId, entryId))).for("update");
    if (!row) throw new Error("Datei nicht mehr vorhanden.");
    // Live recheck under the row lock (rights may have changed meanwhile).
    const { book, permission } = await requireCashbookEntry(await liveCashbookActor(tx, user), entryId, tx);
    if (!canRemoveWorkingFile(permission, !!book.closedAt, user.id, row.uploadedBy)) throw new Error("Du darfst diese Bearbeitungshilfe nicht löschen.");
    await tx.delete(cashbookWorkingFiles).where(eq(cashbookWorkingFiles.id, row.id));
    if (row.url) await activity(tx, user, book.id, entryId, "working_link_removed", { label: row.filename, url: row.url });
    else await activity(tx, user, book.id, entryId, "working_file_removed", { filename: row.filename, sha256: row.sha256 });
    return row.path;
  });
  if (path) await deleteStoredFile(path);
}
