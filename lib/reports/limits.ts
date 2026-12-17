// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { rateLimit } from "@/lib/rate-limit";
import { createSlotLimiter } from "@/lib/concurrency";

/**
 * Rechenintensive interne PDF-, Word- und ZIP-Erzeugung (Reports, Protokollvorlagen,
 * Antragsunterlagen, Vorgangs-ZIPs): höchstens 20 je Person und Minute. Die
 * Tabellenexporte haben ihr eigenes Limit (`TABLE_EXPORT_RATE_LIMIT`).
 */
export const REPORT_RATE_LIMIT = { limit: 20, windowMs: 60_000 } as const;

export function allowReport(userId: number): boolean {
  return rateLimit(`report:${userId}`, REPORT_RATE_LIMIT.limit, REPORT_RATE_LIMIT.windowMs);
}

export const REPORT_RATE_LIMIT_MESSAGE = "Zu viele Exporte in kurzer Zeit. Bitte kurz warten und erneut versuchen.";

/**
 * ZIP-Downloads halten alle Dateien (bis `ZIP_MAX_TOTAL_BYTES`) im Speicher: höchstens zwei
 * gleichzeitig, je Person einer. Ist kein Platz frei, wird sofort mit 503 abgewiesen.
 */
export const downloadZipSlots = createSlotLimiter({ global: 2, perKey: 1 });
export const ZIP_BUSY_MESSAGE = "Gerade werden zu viele ZIP-Dateien erstellt. Bitte kurz warten und erneut versuchen.";
