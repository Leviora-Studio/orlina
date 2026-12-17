// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Pure validation for saved Nextcloud connections (boards and cashbooks).
// Kept free of the WebDAV client so callers and tests can use it directly.
import { isSafeExternalUrl } from "@/lib/url-guard";

/**
 * The WebDAV client encodes a path by swapping separators for these literal placeholders and back
 * after percent-encoding; a name containing one therefore gains real `/` or `\\` separators.
 */
export const WEBDAV_PATH_SENTINEL = /__PATH_SEPARATOR_(?:POSIX|WINDOWS)__/i;

/** Folder paths must stay inside the configured WebDAV collection and must not alter the request URL. */
export function invalidNextcloudFolder(folder: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(folder);
  } catch {
    return true;
  }
  return [folder, decoded].some(value =>
    /[\x00-\x1f\x7f\\?#]/.test(value) || WEBDAV_PATH_SENTINEL.test(value) ||
    value.split("/").some(segment => segment.trim() === "." || segment.trim() === ".."));
}

/**
 * Öffentliche https-URL ohne eingebettete Zugangsdaten, Query oder Fragment.
 * Zugangsdaten gehören verschlüsselt ins Passwortfeld; in der URL lägen sie im
 * Klartext in der Datenbank und im Verlauf.
 */
export function isAllowedNextcloudUrl(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  return u.protocol === "https:" && !u.username && !u.password && !u.search && !u.hash && !value.includes("?") && !value.includes("#") && isSafeExternalUrl(value);
}

type NcDestination = { ncUrl: string | null; ncUsername: string | null };
type NcConfig = NcDestination & { targetFolder: string | null };

/** Save-time validation shared by board and cashbook archives (both send Basic-Auth credentials). */
export function nextcloudConfigError(config: NcConfig): string | null {
  if ([config.ncUrl, config.ncUsername, config.targetFolder].some(value => value != null && /[\x00-\x1f\x7f]/.test(value))) {
    return "URL, Benutzername und Zielordner dürfen keine Steuerzeichen enthalten.";
  }
  if (config.ncUrl && !isAllowedNextcloudUrl(config.ncUrl)) {
    return "Nextcloud-URL muss eine öffentliche https://-Adresse ohne Zugangsdaten, Parameter oder Anker sein (keine internen/privaten Hosts).";
  }
  if (config.targetFolder && invalidNextcloudFolder(config.targetFolder)) {
    return "Der Zielordner darf keine Pfadsegmente „.“ oder „..“, keine Backslashes, kein „?“ oder „#“, keine WebDAV-Platzhalter („__PATH_SEPARATOR_…__“) und keine ungültige %-Kodierung enthalten.";
  }
  return null;
}

function canonicalNcUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).href;
  } catch {
    return value;
  }
}

/**
 * A stored (write-only) password may only be reused for the same server and
 * user. Otherwise anyone allowed to edit the connection could redirect the
 * saved secret to a server of their choice (same rule as the SMTP settings).
 */
export function sameNextcloudDestination(a: NcDestination, b: NcDestination): boolean {
  return canonicalNcUrl(a.ncUrl) === canonicalNcUrl(b.ncUrl) && (a.ncUsername ?? null) === (b.ncUsername ?? null);
}

export const NEXTCLOUD_PASSWORD_REENTRY =
  "Bei geänderter Nextcloud-URL oder geändertem Benutzer bitte das Passwort erneut eingeben.";

/**
 * Resolve the encrypted password to store: a new password wins; the stored one
 * is kept only for an unchanged destination. Without a destination it is dropped.
 */
export function retainedNextcloudPassword(
  existing: (NcDestination & { ncPasswordEnc: string | null }) | null | undefined,
  next: NcDestination,
  newPasswordEnc: string | null,
): { passwordEnc: string | null } | { error: string } {
  if (newPasswordEnc) return { passwordEnc: newPasswordEnc };
  if (!existing?.ncPasswordEnc) return { passwordEnc: null };
  if (sameNextcloudDestination(existing, next)) return { passwordEnc: existing.ncPasswordEnc };
  if (!next.ncUrl || !next.ncUsername) return { passwordEnc: null };
  return { error: NEXTCLOUD_PASSWORD_REENTRY };
}
