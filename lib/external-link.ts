// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
/**
 * Von Nutzern angegebene externe Links (z. B. ein interner Nextcloud-Dateilink).
 * Orlina speichert nur die Adresse und ruft das Ziel nie selbst ab.
 */
export const MAX_LINK_LENGTH = 2000;

/** Nur http(s)-Links ohne Zugangsdaten; gibt die normalisierte Adresse zurück. */
export function parseExternalLink(raw: unknown): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) throw new Error("Bitte einen Link angeben.");
  if (value.length > MAX_LINK_LENGTH) throw new Error(`Link zu lang (max. ${MAX_LINK_LENGTH} Zeichen).`);
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("Bitte einen vollständigen Link angeben, z. B. https://cloud.example.org/f/123."); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Nur Links mit http:// oder https:// sind erlaubt.");
  if (url.username || url.password) throw new Error("Der Link darf keine Zugangsdaten enthalten.");
  if (!url.hostname) throw new Error("Bitte einen vollständigen Link angeben.");
  const href = url.href;
  if (href.length > MAX_LINK_LENGTH) throw new Error(`Link zu lang (max. ${MAX_LINK_LENGTH} Zeichen).`);
  return href;
}

/** Zieladresse für die Anzeige, z. B. „cloud.example.org“. */
export function linkHost(url: string): string {
  try { return new URL(url).host; } catch { return ""; }
}
