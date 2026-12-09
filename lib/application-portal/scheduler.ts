// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Hintergrundarbeit des Antragsportals: ausstehende Antrags-PDFs wiederholen und
// abgelaufene Entwürfe täglich ab 03:00 Uhr (Europe/Berlin) endgültig löschen.
import { pool } from "@/lib/db";
import { purgeExpiredDrafts } from "@/lib/application-portal/drafts";
import { retryApplicationPdfs } from "@/lib/application-portal/jobs";

export async function runDailyDraftCleanup(now = new Date()): Promise<boolean> {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now).map((part) => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) < 3) return false;
  const previous = (await pool.query("select last_date from maintenance_runs where name='application_drafts'")).rows[0];
  if (previous?.last_date === date) return false;
  await purgeExpiredDrafts(now);
  await pool.query("insert into maintenance_runs(name,last_date) values ('application_drafts',$1) on conflict(name) do update set last_date=excluded.last_date", [date]);
  return true;
}

const globals = globalThis as unknown as { __applicationPortalScheduler?: boolean };
export function startApplicationPortalScheduler() {
  if (globals.__applicationPortalScheduler) return;
  globals.__applicationPortalScheduler = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await retryApplicationPdfs(); await runDailyDraftCleanup(); }
    catch (error) { console.error("[application-portal] Hintergrundlauf fehlgeschlagen", error instanceof Error ? error.name : "Error"); }
    finally { running = false; }
  };
  setTimeout(() => void tick(), 30_000);
  setInterval(() => void tick(), 120_000);
}
