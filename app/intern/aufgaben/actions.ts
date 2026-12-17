// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { userTaskPrefs } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { isDbId } from "@/lib/db-id";
import { normalizeHomePref, type HomePref } from "@/lib/home-dashboard";

export type TaskBoardPref = {
  enabled?: boolean;
  excludedStatusIds?: number[];
  fields?: string[];
};
export type TaskPrefs = {
  boards?: Record<string, TaskBoardPref>;
  /** Vom Nutzer per Drag&Drop bestimmte Board-Reihenfolge (für „nach Board"). */
  boardOrder?: number[];
  home?: HomePref;
};

/** Grenzen der persönlichen Einstellungen (Schutz vor übergroßen JSONB-Werten). */
const MAX_PREF_BOARDS = 500;
const MAX_EXCLUDED_STATUSES = 200;
const MAX_FIELDS = 50;
const MAX_FIELD_KEY_LENGTH = 40;
const MAX_BOARD_ORDER = 500;
const MAX_PREFS_JSON_BYTES = 256 * 1024;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value != null && typeof value === "object" && !Array.isArray(value);

/** Eindeutige, gültige Datenbank-IDs in Eingabereihenfolge, höchstens `max`. */
function idList(value: unknown, max: number): number[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<number>();
  for (const n of value.slice(0, max)) if (isDbId(n)) out.add(n);
  return [...out];
}

function normalizeBoards(input: unknown): Record<string, TaskBoardPref> {
  const out: Record<string, TaskBoardPref> = {};
  if (!isPlainObject(input)) return out;
  let count = 0;
  for (const [k, v] of Object.entries(input)) {
    if (count >= MAX_PREF_BOARDS) break;
    // Schlüssel sind Board-IDs als Text.
    if (!/^[1-9]\d{0,9}$/.test(k) || !isDbId(Number(k)) || !isPlainObject(v)) continue;
    const fields = Array.isArray(v.fields)
      ? [...new Set(v.fields.slice(0, MAX_FIELDS).filter((f): f is string => typeof f === "string" && f.length > 0 && f.length <= MAX_FIELD_KEY_LENGTH))]
      : [];
    out[k] = {
      enabled: v.enabled !== false,
      excludedStatusIds: idList(v.excludedStatusIds, MAX_EXCLUDED_STATUSES),
      fields,
    };
    count++;
  }
  return out;
}

/**
 * Speichert (teilweise) die Aufgaben-/Startseiten-Einstellungen. Nur die
 * übergebenen Top-Level-Schlüssel werden gesetzt — der Rest bleibt erhalten
 * (atomarer JSONB-Merge via `||`), damit Aufgaben- und Startseiten-Settings
 * sich nicht gegenseitig überschreiben.
 */
export async function saveTaskPrefsAction(partial: TaskPrefs): Promise<void> {
  const user = await requireUser();
  if (!isPlainObject(partial)) return;
  const patch: TaskPrefs = {};
  if (partial.boards !== undefined) patch.boards = normalizeBoards(partial.boards);
  if (partial.boardOrder !== undefined) patch.boardOrder = idList(partial.boardOrder, MAX_BOARD_ORDER);
  if (partial.home !== undefined) {
    patch.home = normalizeHomePref(partial.home);
  }
  const json = JSON.stringify(patch);
  if (Buffer.byteLength(json, "utf8") > MAX_PREFS_JSON_BYTES) return;

  await db
    .insert(userTaskPrefs)
    .values({ userId: user.id, config: patch })
    .onConflictDoUpdate({
      target: userTaskPrefs.userId,
      set: {
        config: sql`coalesce(${userTaskPrefs.config}, '{}'::jsonb) || ${json}::jsonb`,
      },
    });
}
