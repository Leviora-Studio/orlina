// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { readFile } from "node:fs/promises";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { meetingDocuments } from "@/lib/db/schema";
import { absPath, deleteStoredFile, saveNamedBuffer } from "@/lib/attachments";
import { activeRows } from "@/lib/trash-visibility";

/** Unterlage ohne Zuordnung: entweder eine Datei (path/mime/size) oder ein Link (url). */
export type DocumentCopy = Pick<typeof meetingDocuments.$inferSelect, "filename" | "path" | "mime" | "size" | "url">;

export function activeDocuments(topicId: number) {
  return db.select().from(meetingDocuments).where(and(activeRows.meetingDocuments, eq(meetingDocuments.topicId, topicId))).orderBy(asc(meetingDocuments.id));
}
/**
 * Eigenständige Kopien der Unterlagen eines TOPs: Dateien werden neu gespeichert, Links übernommen.
 * Ergänzt `into` einzeln, damit nach einem Fehler alle schon geschriebenen Dateien entfernt werden können.
 */
export async function copyDocuments(topicId: number, folder: string, into: DocumentCopy[]) {
  for (const doc of await activeDocuments(topicId)) {
    if (doc.path == null) { into.push({ filename: doc.filename, path: null, mime: null, size: null, url: doc.url }); continue; }
    const saved = await saveNamedBuffer(folder, doc.filename, await readFile(absPath(doc.path)), doc.mime!);
    into.push({ filename: saved.filename, path: saved.relPath, mime: saved.mime, size: saved.size, url: null });
  }
}
export async function discardDocumentCopies(copies: DocumentCopy[]) {
  for (const copy of copies) if (copy.path != null) await deleteStoredFile(copy.path);
}
/** Unterlagen für PDF- und Wordexport: Dateien mit Namen, Links zusätzlich anklickbar. */
export async function exportDocuments(topicId: number): Promise<{ text: string; href?: string }[]> {
  return (await activeDocuments(topicId)).map(doc => doc.url ? { text: `${doc.filename} (Link)`, href: doc.url } : { text: doc.filename });
}
