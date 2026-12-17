// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Einstellungen und Standorte des Antragsportals (docs/ANTRAGSPORTAL_PLAN.md).
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationFormModules, applicationSettings, boards, locations, type User } from "@/lib/db/schema";
import { isLiveAdmin } from "@/lib/authz";
import { listPublicLocations } from "@/lib/public-application-submission";
import { boardRoleIssues } from "@/lib/application-board-roles";
import { activeRows } from "@/lib/trash-visibility";
import { sanitizeMultiLine } from "@/lib/text";

export class PortalSettingsError extends Error {}

export async function getApplicationSettings() {
  const [row] = await db.select().from(applicationSettings).where(eq(applicationSettings.id, 1));
  if (!row) throw new Error("Die Einstellungen des Antragsportals fehlen (Migration 0122).");
  return row;
}

/** Erklärungstext und Datenschutz-Link; eine Textänderung erhöht die Erklärungsversion. */
export async function saveApplicationSettings(user: User, input: { revision: number; declarationText: unknown; privacyUrl: unknown }) {
  if (!user.isActive || user.role !== "admin") throw new PortalSettingsError("Nur Administrationskonten verwalten das Antragsportal.");
  const text = sanitizeMultiLine(input.declarationText).trim();
  if (text.length < 20 || text.length > 10_000) throw new PortalSettingsError("Bitte einen Erklärungstext zwischen 20 und 10.000 Zeichen eingeben.");
  const rawUrl = typeof input.privacyUrl === "string" ? input.privacyUrl.trim() : "";
  let privacyUrl: string | null = null;
  if (rawUrl) {
    try { const url = new URL(rawUrl); if (!["https:", "http:"].includes(url.protocol)) throw new Error(); privacyUrl = url.toString(); }
    catch { throw new PortalSettingsError("Bitte einen gültigen Link zur Datenschutzerklärung (http/https) eingeben."); }
  }
  return db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) throw new PortalSettingsError("Nur Administrationskonten verwalten das Antragsportal.");
    const [current] = await tx.select().from(applicationSettings).where(eq(applicationSettings.id, 1)).for("update");
    if (!current || current.revision !== input.revision) throw new PortalSettingsError("Die Einstellungen wurden inzwischen geändert. Bitte neu laden.");
    const changed = current.declarationText !== text;
    await tx.update(applicationSettings).set({ declarationText: text, declarationVersion: changed ? current.declarationVersion + 1 : current.declarationVersion, privacyUrl, revision: current.revision + 1, updatedAt: new Date() }).where(eq(applicationSettings.id, 1));
  });
}

export type PortalLocation = { id: number; name: string; thresholdCents: number; boardId: number };

/**
 * Standorte, über die das Antragsportal Anträge annimmt: Modul „finance“ aktiv,
 * vollständig geroutet (gleiche Quelle wie bisher), Antragsboard mit Finanzantrag
 * und Studierendenausweis sowie vollständigen Pflichtspalten.
 */
export async function listPortalLocations(reader: Pick<typeof db, "select"> = db): Promise<PortalLocation[]> {
  const [moduleState] = await reader.select().from(applicationFormModules).where(eq(applicationFormModules.id, 1));
  if (moduleState?.activeModule !== "finance") return [];
  const routed = await listPublicLocations({ includeFinance: true }, reader);
  if (!routed.length) return [];
  const rows = await reader.select({ id: locations.id, name: locations.name, thresholdCents: locations.offerThresholdCents, boardId: boards.id, board: boards })
    .from(locations).innerJoin(boards, and(activeRows.boards, eq(boards.id, locations.targetBoardId)))
    .where(and(inArray(locations.id, routed.map((row) => row.id)), eq(locations.module, "finance")));
  const result: PortalLocation[] = [];
  for (const row of routed) {
    const match = rows.find((candidate) => candidate.id === row.id);
    if (!match) continue;
    const fields = match.board.attachmentFields;
    if (fields != null && !(fields.includes("finance_request") && fields.includes("student_card"))) continue;
    if ((await boardRoleIssues(match.board, reader)).length) continue;
    result.push({ id: match.id, name: match.name, thresholdCents: match.thresholdCents, boardId: match.boardId });
  }
  return result;
}

export async function setOfferThreshold(user: User, locationId: number, cents: number) {
  if (!user.isActive || user.role !== "admin") throw new PortalSettingsError("Nur Administrationskonten verwalten Standorte.");
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000) throw new PortalSettingsError("Bitte einen Betrag zwischen 0 € und 1.000.000 € eingeben.");
  await db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) throw new PortalSettingsError("Nur Administrationskonten verwalten Standorte.");
    const [row] = await tx.update(locations).set({ offerThresholdCents: cents }).where(and(activeRows.locations, eq(locations.id, locationId), eq(locations.module, "finance"))).returning({ id: locations.id });
    if (!row) throw new PortalSettingsError("Standort nicht gefunden.");
  });
}
