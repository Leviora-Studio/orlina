// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BIDI_CONTROLS, sanitizeSingleLine } from "@/lib/text";

export type AttachmentFolder = { id: number; name: string };

/** Keep newly entered names portable and unchanged in the cloud archive. */
export function organizationName(raw: unknown): string | null {
  if (typeof raw !== "string" || /[\x00-\x1f\x7f]/.test(raw)) return null;
  const name = sanitizeSingleLine(raw).normalize("NFC");
  if (!name || name.length > 120 || Buffer.byteLength(name, "utf8") > 255 ||
      /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) || name.startsWith(".") ||
      name.endsWith(".") || name.includes("..")) return null;
  return name;
}

/** The WebDAV client turns these literal placeholders into real `/` or `\\` separators (see lib/nextcloud-config.ts). */
const WEBDAV_SENTINELS = /__PATH_SEPARATOR_(?:POSIX|WINDOWS)__/gi;

function cleanSegmentText(s: string): string {
  let cleaned = s.replace(BIDI_CONTROLS, "").replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, "_")
    .replace(/\.{2,}/g, "_").replace(/^\.+/, "")
    .replace(/\s+/g, " ").trim();
  // Last, and until stable: the replacements above or a removed placeholder can join a new one.
  for (let next = cleaned.replace(WEBDAV_SENTINELS, "_"); next !== cleaned; next = cleaned.replace(WEBDAV_SENTINELS, "_")) cleaned = next;
  return cleaned;
}

function truncateSegment(value: string, maxChars: number, maxBytes: number): string {
  let result = "";
  for (const char of value) {
    if (result.length + char.length > maxChars || Buffer.byteLength(result + char, "utf8") > maxBytes) break;
    result += char;
  }
  return result;
}

export function sanitizeSegment(s: string): string {
  return truncateSegment(cleanSegmentText(s), 120, 255) || "ordner";
}

/**
 * Wie `sanitizeSegment`, bewahrt aber eine kurze Dateiendung beim Kürzen: ein Name wie
 * `<115 Zeichen>.html.pdf` verliert beim Kürzen auf 120 Zeichen sonst `.pdf` und würde im ZIP
 * oder in Nextcloud als `.html` landen.
 */
export function sanitizeArchiveFilename(s: string): string {
  const cleaned = cleanSegmentText(s);
  if (!cleaned) return "ordner";
  const dot = cleaned.lastIndexOf(".");
  if (dot <= 0) return truncateSegment(cleaned, 120, 255) || "ordner";
  const ext = cleaned.slice(dot);
  if (ext.length > 16 || Buffer.byteLength(ext, "utf8") > 32) {
    return truncateSegment(cleaned, 120, 255) || "ordner";
  }
  const baseChars = Math.max(1, 120 - ext.length);
  const baseBytes = Math.max(1, 255 - Buffer.byteLength(ext, "utf8"));
  let base = truncateSegment(cleaned.slice(0, dot), baseChars, baseBytes).replace(/\.+$/, "").trim();
  let joined = `${base || "d"}${ext}`;
  if (WEBDAV_SENTINELS.test(joined)) {
    base = cleanSegmentText(base).replace(/\.+$/, "").trim();
    joined = `${truncateSegment(base || "d", baseChars, baseBytes).replace(/\.+$/, "").trim() || "d"}${ext}`;
  }
  return joined;
}

function shortenUtf8(value: string, budget: number): string {
  let result = "";
  for (const char of value) {
    if (Buffer.byteLength(result + char, "utf8") > budget) break;
    result += char;
  }
  return result;
}

/** Add a portable conflict suffix before the extension of an archive filename. */
export function archiveConflictName(filename: string, sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new Error("Invalid archive conflict sequence");
  const dot = filename.lastIndexOf(".");
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  const extension = dot > 0 ? filename.slice(dot) : "";
  const suffix = sequence === 1 ? "_Orlina" : `_Orlina_${sequence}`;
  // Reserve the suffix and at least one basename byte even for legacy extensions.
  const ext = shortenUtf8(extension, 254 - Buffer.byteLength(suffix));
  return `${shortenUtf8(base, 255 - Buffer.byteLength(suffix + ext)) || "d"}${suffix}${ext}`;
}

/** Shared cloud/ZIP layout; never overwrite colliding legacy filenames. */
export function attachmentArchiveLayout<T extends { id: number; filename: string; folderId: number | null }>(
  folders: AttachmentFolder[], files: T[],
): { directories: string[]; files: { attachment: T; name: string }[] } {
  function reserve(raw: string, id: number, used: Set<string>, isFile: boolean): string {
    const name = isFile ? sanitizeArchiveFilename(raw) : sanitizeSegment(raw);
    let candidate = shortenUtf8(name, 255);
    let count = 0;
    const dot = name.lastIndexOf(".");
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : "";
    while (used.has(candidate.toLocaleLowerCase("en-US"))) {
      const discriminator = ` (${id}${count++ ? `-${count}` : ""})`;
      // Legacy extensions can themselves exceed the component byte limit.
      // Reserve the unique suffix first and leave room for a basename.
      const suffix = `${discriminator}${shortenUtf8(ext, 254 - Buffer.byteLength(discriminator))}`;
      candidate = `${shortenUtf8(base, 255 - Buffer.byteLength(suffix))}${suffix}`;
    }
    used.add(candidate.toLocaleLowerCase("en-US"));
    return candidate;
  }
  const rootUsed = new Set<string>();
  const names = new Map<number, string>();
  for (const folder of [...folders].sort((a, b) => a.id - b.id)) {
    names.set(folder.id, reserve(folder.name, folder.id, rootUsed, false));
  }
  const folderUsed = new Map<number, Set<string>>();
  const entries = [...files].sort((a, b) => a.id - b.id).map((attachment) => {
    const folder = attachment.folderId == null ? null : names.get(attachment.folderId);
    if (attachment.folderId != null && !folder) throw new Error("Unknown attachment folder");
    const occupied = folder ? (folderUsed.get(attachment.folderId!) ?? new Set<string>()) : rootUsed;
    const filename = reserve(attachment.filename, attachment.id, occupied, true);
    if (folder) folderUsed.set(attachment.folderId!, occupied);
    return { attachment, name: folder ? `${folder}/${filename}` : filename };
  });
  return { directories: [...names.values()], files: entries };
}
