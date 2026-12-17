// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { rateLimit } from "@/lib/rate-limit";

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
