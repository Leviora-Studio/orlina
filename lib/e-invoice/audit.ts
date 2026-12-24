// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import type { StoredFile } from "@/lib/attachments";

/** Angaben zur Originalrechnung für das Dateiprotokoll (die Zeile selbst beschreibt das lesbare PDF). */
export const originalFileDetails = (original: StoredFile | null | undefined) =>
  original ? { originalInvoice: { size: original.size, mime: original.mime, sha256: original.sha256 } } : {};
