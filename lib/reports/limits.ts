// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { rateLimit } from "@/lib/rate-limit";
import { createSlotLimiter } from "@/lib/concurrency";
import { withPdfRenderContext } from "@/lib/pdf-render/chromium";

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

/**
 * PDF-Reports mit angehängten Unterlagen (Kassenbuch-Report, Antragsexporte) laden bis zu
 * 300 MB Dateien in den Speicher, bevor Chromium rendert: höchstens zwei gleichzeitig, je
 * Person einer. Der Platz wird vor dem Lesen der Dateien reserviert; sonst sofort 503.
 */
export const reportPdfSlots = createSlotLimiter({ global: 2, perKey: 1 });
export const REPORT_BUSY_MESSAGE = "Gerade werden zu viele Berichte erstellt. Bitte kurz warten und erneut versuchen.";
export async function withReportSlot(
  userId: number,
  headers: Record<string, string>,
  build: () => Promise<Response>,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) {
    return Response.json({ error: "Die PDF-Erzeugung wurde abgebrochen." }, { status: 499, headers });
  }
  const release = reportPdfSlots.tryAcquire(`user:${userId}`);
  if (!release) return Response.json({ error: REPORT_BUSY_MESSAGE }, { status: 503, headers: { ...headers, "Retry-After": "30" } });
  try {
    return await withPdfRenderContext({ signal }, build);
  } finally {
    release();
  }
}
