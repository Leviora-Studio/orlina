// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createSlotLimiter } from "@/lib/concurrency";

/**
 * Gleichzeitigkeitsgrenze für öffentliche Mehrfach-Uploads (4 × 25 MiB = ~100 MiB
 * pro Browser-Antragseinreichung): höchstens 2 global, 1 pro IP-HMAC.
 */
export const publicSubmissionSlots = createSlotLimiter({ global: 2, perKey: 1 });

/**
 * Gleichzeitigkeitsgrenze für öffentliche Einzel-Datei-Uploads (je max. 25 MiB:
 * Nachreichungen/Quittungen auf der Statusseite, Studierendenausweis im Portal):
 * höchstens 4 global, 2 pro IP-HMAC.
 */
export const publicSingleUploadSlots = createSlotLimiter({ global: 4, perKey: 2 });

/** Tages-Backstop für öffentliche Browser-Antragseinreichungen je IP-HMAC. */
export const FORM_SUBMIT_DAY_LIMIT = {
  limit: 100,
  windowMs: 24 * 60 * 60 * 1000,
} as const;

export const PUBLIC_UPLOAD_BUSY_MESSAGE =
  "Gerade werden zu viele Dateien gleichzeitig hochgeladen. Bitte versuche es in einigen Sekunden erneut.";
