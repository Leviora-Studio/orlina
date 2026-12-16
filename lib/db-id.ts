// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Größte ID einer PostgreSQL-`integer`-Spalte (serial). */
export const MAX_DB_ID = 2147483647;

/**
 * Gültige Datenbank-ID (1 … 2147483647). Größere Werte würden in PostgreSQL
 * einen Integer-Überlauf (22003, HTTP 500) statt eines sauberen 404 auslösen.
 */
export function isDbId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_DB_ID;
}
