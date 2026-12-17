// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Schreibende Abläufe des Beschlussregisters. Jede Funktion prüft die aktuelle Person
// und ihre Rechte erneut (Server Actions rufen nur diese Funktionen auf).
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { groups, resolutionActivity, resolutionRegisterAccess, resolutionRegisters, resolutions, resolutionSettings, users, type Resolution, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import { typedConfirmationError } from "@/lib/confirmation";
import { parseAccessLevel } from "@/lib/access-level";
import { berlinInputDate } from "@/lib/meetings/validation";
import { requireMeeting } from "@/lib/meetings/access";
import { formatResolutionNumber, parseNumbering, type ResolutionNumbering } from "./numbering";
import { ResolutionError, getRegister, registerLevel, requireRegister } from "./access";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function liveUser(tx: Tx, user: User, admin = false): Promise<User> {
  const [row] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
  if (!row || !row.isActive || row.isSystem || row.sessionVersion !== user.sessionVersion) throw new ResolutionError("Dein Konto ist nicht aktiv.");
  if (admin && row.role !== "admin") throw new ResolutionError("Nur Administrationskonten dürfen das Beschlussregister einrichten.");
  return row;
}

function dateField(value: unknown, label: string): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new ResolutionError(`${label}: Bitte ein gültiges Datum wählen.`);
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 9999 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new ResolutionError(`${label}: Bitte ein gültiges Datum wählen.`);
  return text;
}

function countField(value: unknown, label: string): number | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return null;
  if (!/^\d{1,6}$/.test(text) || Number(text) > 100000) throw new ResolutionError(`${label}: Bitte eine ganze Zahl ab 0 eingeben.`);
  return Number(text);
}

const de = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : "—");

// --- Einstellungen und Unterregister (nur Admin) ----------------------------

export async function setResolutionsPublic(user: User, enabled: boolean, confirmation: unknown): Promise<void> {
  if (typeof enabled !== "boolean") throw new ResolutionError("Ungültige Änderung.");
  const error = typedConfirmationError(confirmation, enabled ? "ÖFFENTLICH" : "VERBERGEN");
  if (error) throw new ResolutionError(error.error);
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    await tx.update(resolutionSettings).set({ publicEnabled: enabled, revision: sql`${resolutionSettings.revision} + 1`, updatedAt: new Date() }).where(eq(resolutionSettings.id, 1));
  });
}

function registerName(value: unknown): string {
  const name = sanitizeSingleLine(value);
  if (!name) throw new ResolutionError("Bitte einen Namen für das Unterregister eingeben.");
  if (name.length > 120) throw new ResolutionError("Der Name darf höchstens 120 Zeichen haben.");
  return name;
}

function description(value: unknown): string | null {
  const text = sanitizeMultiLine(value).trim();
  if (text.length > 1000) throw new ResolutionError("Die Beschreibung darf höchstens 1000 Zeichen haben.");
  return text || null;
}

function uniqueName(error: unknown): never {
  if ((error as { code?: string; cause?: { code?: string } })?.code === "23505" || (error as { cause?: { code?: string } })?.cause?.code === "23505") {
    throw new ResolutionError("Es gibt bereits ein Unterregister mit diesem Namen (auch im Papierkorb). Bitte einen anderen Namen wählen.");
  }
  throw error;
}

export async function createRegister(user: User, input: { name: unknown; description: unknown; numbering: Parameters<typeof parseNumbering>[0] }): Promise<number> {
  const name = registerName(input.name);
  const text = description(input.description);
  const numbering = parseNumbering(input.numbering);
  if (!numbering.ok) throw new ResolutionError(numbering.error);
  try {
    return await db.transaction(async (tx) => {
      await liveUser(tx, user, true);
      const [{ position }] = await tx.select({ position: sql<number>`coalesce(max(${resolutionRegisters.position}), -1) + 1` }).from(resolutionRegisters);
      const [row] = await tx.insert(resolutionRegisters).values({
        name, description: text, position: Number(position),
        numberPrefix: numbering.value.prefix, numberSeparator: numbering.value.separator, numberPadding: numbering.value.padding,
        numberCode: numbering.value.code, numberNext: numbering.value.next,
      }).returning({ id: resolutionRegisters.id });
      return row.id;
    });
  } catch (error) {
    if (error instanceof ResolutionError) throw error;
    uniqueName(error);
  }
}

async function lockRegister(tx: Tx, id: number, revision?: number) {
  const [register] = await tx.select().from(resolutionRegisters).where(and(eq(resolutionRegisters.id, id), isNull(resolutionRegisters.deletedAt))).for("update");
  if (!register) throw new ResolutionError("Das Unterregister ist nicht verfügbar.");
  if (revision !== undefined && register.revision !== revision) throw new ResolutionError("Das Unterregister wurde zwischenzeitlich geändert. Bitte neu laden.");
  return register;
}

export async function updateRegister(user: User, id: number, input: { name: unknown; description: unknown }, revision: number): Promise<void> {
  const name = registerName(input.name);
  const text = description(input.description);
  try {
    await db.transaction(async (tx) => {
      await liveUser(tx, user, true);
      await lockRegister(tx, id, revision);
      await tx.update(resolutionRegisters).set({ name, description: text, revision: sql`${resolutionRegisters.revision} + 1` }).where(eq(resolutionRegisters.id, id));
    });
  } catch (error) {
    if (error instanceof ResolutionError) throw error;
    uniqueName(error);
  }
}

/** Neues Nummernformat; gilt ab der nächsten Vergabe, vergebene Nummern bleiben unverändert. */
export async function updateRegisterNumbering(user: User, id: number, input: Parameters<typeof parseNumbering>[0], revision: number): Promise<ResolutionNumbering> {
  const numbering = parseNumbering(input);
  if (!numbering.ok) throw new ResolutionError(numbering.error);
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    await lockRegister(tx, id, revision);
    await tx.update(resolutionRegisters).set({
      numberPrefix: numbering.value.prefix, numberSeparator: numbering.value.separator, numberPadding: numbering.value.padding,
      numberCode: numbering.value.code, numberNext: numbering.value.next, revision: sql`${resolutionRegisters.revision} + 1`,
    }).where(eq(resolutionRegisters.id, id));
  });
  return numbering.value;
}

export async function moveRegister(user: User, id: number, direction: "up" | "down"): Promise<void> {
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    const list = await tx.select({ id: resolutionRegisters.id }).from(resolutionRegisters).where(isNull(resolutionRegisters.deletedAt)).orderBy(resolutionRegisters.position, resolutionRegisters.name).for("update");
    const index = list.findIndex((row) => row.id === id);
    const swap = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || swap < 0 || swap >= list.length) return;
    [list[index], list[swap]] = [list[swap], list[index]];
    for (const [position, row] of list.entries()) await tx.update(resolutionRegisters).set({ position }).where(eq(resolutionRegisters.id, row.id));
  });
}

export async function addRegisterAccess(user: User, registerId: number, subject: { userId?: unknown; groupId?: unknown }, level: unknown): Promise<void> {
  const accessLevel = parseAccessLevel(level);
  if (!accessLevel) throw new ResolutionError("Bitte lesend oder schreibend wählen.");
  const userId = subject.userId === undefined ? null : Number(subject.userId);
  const groupId = subject.groupId === undefined ? null : Number(subject.groupId);
  const valid = (id: number | null) => id !== null && Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
  if (valid(userId) === valid(groupId)) throw new ResolutionError("Bitte eine Person oder eine Gruppe auswählen.");
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    await lockRegister(tx, registerId);
    if (userId !== null) {
      const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.isSystem, false))).for("share");
      if (!target) throw new ResolutionError("Die Person ist nicht verfügbar.");
      await tx.insert(resolutionRegisterAccess).values({ registerId, userId, accessLevel }).onConflictDoUpdate({ target: [resolutionRegisterAccess.registerId, resolutionRegisterAccess.userId], set: { accessLevel } });
    } else {
      const [target] = await tx.select({ id: groups.id }).from(groups).where(and(activeRows.groups, eq(groups.id, groupId!))).for("share");
      if (!target) throw new ResolutionError("Die Gruppe ist nicht verfügbar.");
      await tx.insert(resolutionRegisterAccess).values({ registerId, groupId, accessLevel }).onConflictDoUpdate({ target: [resolutionRegisterAccess.registerId, resolutionRegisterAccess.groupId], set: { accessLevel } });
    }
  });
}

export async function updateRegisterAccess(user: User, registerId: number, accessId: number, level: unknown): Promise<void> {
  const accessLevel = parseAccessLevel(level);
  if (!accessLevel || !Number.isSafeInteger(accessId) || accessId < 1 || accessId > 2147483647) throw new ResolutionError("Ungültige Freigabe.");
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    await lockRegister(tx, registerId);
    const [grant] = await tx
      .select({ id: resolutionRegisterAccess.id, userId: resolutionRegisterAccess.userId, groupId: resolutionRegisterAccess.groupId })
      .from(resolutionRegisterAccess)
      .where(and(eq(resolutionRegisterAccess.id, accessId), eq(resolutionRegisterAccess.registerId, registerId)))
      .for("update");
    if (!grant) return;
    if (grant.userId != null) {
      const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, grant.userId), eq(users.isActive, true), eq(users.isSystem, false))).for("share");
      if (!target) throw new ResolutionError("Die Person ist nicht verfügbar.");
    } else if (grant.groupId != null) {
      const [target] = await tx.select({ id: groups.id }).from(groups).where(and(activeRows.groups, eq(groups.id, grant.groupId))).for("share");
      if (!target) throw new ResolutionError("Die Gruppe ist nicht verfügbar.");
    } else {
      return;
    }
    await tx.update(resolutionRegisterAccess).set({ accessLevel }).where(and(eq(resolutionRegisterAccess.id, accessId), eq(resolutionRegisterAccess.registerId, registerId)));
  });
}

export async function removeRegisterAccess(user: User, registerId: number, accessId: number): Promise<void> {
  if (!Number.isSafeInteger(accessId)) throw new ResolutionError("Ungültige Freigabe.");
  await db.transaction(async (tx) => {
    await liveUser(tx, user, true);
    await lockRegister(tx, registerId);
    await tx.delete(resolutionRegisterAccess).where(and(eq(resolutionRegisterAccess.id, accessId), eq(resolutionRegisterAccess.registerId, registerId)));
  });
}

// --- Beschlüsse ----------------------------------------------------------

export type ResolutionInput = {
  title: unknown; body: unknown; decidedOn: unknown; meeting: unknown; meetingLabel: unknown;
  votesYes: unknown; votesNo: unknown; votesAbstain: unknown; effectiveFrom: unknown; isPublic: unknown; internalNote: unknown;
};

type ParsedInput = Omit<Resolution, "id" | "registerId" | "number" | "repealedOn" | "repealNote" | "revision" | "createdBy" | "updatedBy" | "createdAt" | "updatedAt" | "deletedAt">;

function meetingSnapshot(meeting: { committee: string; title: string; startsAt: Date | null }): string {
  const date = meeting.startsAt ? berlinInputDate(meeting.startsAt).slice(0, 10).split("-").reverse().join(".") : null;
  return [meeting.committee, meeting.title, date].filter(Boolean).join(" · ").slice(0, 300);
}

/** Prüft die Formulardaten. Eine verknüpfte Sitzung muss lesbar sein, außer sie bleibt unverändert. */
async function parseInput(user: User, input: ResolutionInput, existing?: Pick<Resolution, "meetingId" | "meetingLabel">): Promise<ParsedInput> {
  const title = sanitizeSingleLine(input.title);
  if (!title) throw new ResolutionError("Bitte einen Titel eingeben.");
  if (title.length > 300) throw new ResolutionError("Der Titel darf höchstens 300 Zeichen haben.");
  const body = sanitizeMultiLine(input.body).trim();
  if (!body) throw new ResolutionError("Bitte den Beschlusstext eingeben.");
  if (body.length > 50000) throw new ResolutionError("Der Beschlusstext ist zu lang (höchstens 50.000 Zeichen).");
  const internalNote = sanitizeMultiLine(input.internalNote).trim();
  if (internalNote.length > 10000) throw new ResolutionError("Die interne Notiz ist zu lang.");
  const choice = typeof input.meeting === "string" ? input.meeting.trim() : "";
  let meetingId: number | null = null;
  let meetingLabel: string | null = null;
  if (choice === "custom") {
    meetingLabel = sanitizeSingleLine(input.meetingLabel) || null;
    if (!meetingLabel) throw new ResolutionError("Bitte die Sitzung als eigene Angabe eintragen oder „Keine Angabe“ wählen.");
    if (meetingLabel.length > 300) throw new ResolutionError("Die Sitzungsangabe darf höchstens 300 Zeichen haben.");
  } else if (choice) {
    const id = Number(choice);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new ResolutionError("Bitte eine gültige Sitzung auswählen.");
    if (existing?.meetingId === id) {
      meetingId = id;
      meetingLabel = existing.meetingLabel;
    } else {
      const meeting = await requireMeeting(user, id).catch(() => null);
      if (!meeting) throw new ResolutionError("Auf diese Sitzung hast du keinen Zugriff.");
      meetingId = meeting.id;
      meetingLabel = meetingSnapshot(meeting);
    }
  }
  return {
    title, body, internalNote: internalNote || null, meetingId, meetingLabel,
    decidedOn: dateField(input.decidedOn, "Beschlussdatum"),
    effectiveFrom: dateField(input.effectiveFrom, "In Kraft ab"),
    votesYes: countField(input.votesYes, "Dafür"), votesNo: countField(input.votesNo, "Dagegen"), votesAbstain: countField(input.votesAbstain, "Enthaltungen"),
    isPublic: input.isPublic === true || input.isPublic === "on" || input.isPublic === "1",
  };
}

/** Legt einen Beschluss an und vergibt atomar die nächste freie Beschlussnummer des Unterregisters. */
export async function createResolution(user: User, registerId: number, input: ResolutionInput): Promise<{ id: number; number: string }> {
  await requireRegister(user, registerId, "write");
  const values = await parseInput(user, input);
  return db.transaction(async (tx) => {
    const actor = await liveUser(tx, user);
    const register = await lockRegister(tx, registerId);
    const { level } = await requireRegister(actor, registerId, "write", tx);
    if (level !== "write") throw new ResolutionError("Kein Schreibzugriff.");
    let counter = register.numberNext;
    let number = formatResolutionNumber({ prefix: register.numberPrefix, separator: register.numberSeparator, padding: register.numberPadding, code: register.numberCode }, counter);
    // Bereits vergebene Nummern (z. B. nach Zurücksetzen des Zählers) werden übersprungen.
    while ((await tx.select({ id: resolutions.id }).from(resolutions).where(and(eq(resolutions.registerId, registerId), eq(resolutions.number, number))).limit(1)).length) {
      counter += 1;
      number = formatResolutionNumber({ prefix: register.numberPrefix, separator: register.numberSeparator, padding: register.numberPadding, code: register.numberCode }, counter);
    }
    await tx.update(resolutionRegisters).set({ numberNext: counter + 1 }).where(eq(resolutionRegisters.id, registerId));
    const [row] = await tx.insert(resolutions).values({ ...values, registerId, number, createdBy: actor.id, updatedBy: actor.id }).returning({ id: resolutions.id });
    await tx.insert(resolutionActivity).values({ resolutionId: row.id, userId: actor.id, type: "created", detail: `Beschluss ${number} angelegt.` });
    return { id: row.id, number };
  });
}

const NOT_FOUND = "Beschluss nicht gefunden.";

/**
 * Beschluss für eine Änderung: fehlende Beschlüsse und Beschlüsse fremder Unterregister
 * ergeben dieselbe Meldung (keine Rückschlüsse auf IDs); Lesende erfahren nur das fehlende Schreibrecht.
 */
async function resolutionForWrite(user: User, id: number, executor: Tx | typeof db = db) {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new ResolutionError(NOT_FOUND);
  const [row] = await executor.select().from(resolutions).where(and(eq(resolutions.id, id), isNull(resolutions.deletedAt)));
  const register = row ? await getRegister(row.registerId, executor) : null;
  const level = register ? await registerLevel(user, register, executor) : null;
  if (!row || !level) throw new ResolutionError(NOT_FOUND);
  if (level !== "write") throw new ResolutionError("Kein Schreibzugriff auf dieses Beschlussregister.");
  return row;
}

async function lockResolution(tx: Tx, user: User, id: number, revision: number) {
  const actor = await liveUser(tx, user);
  const current = await resolutionForWrite(actor, id, tx);
  await lockRegister(tx, current.registerId);
  const [row] = await tx.select().from(resolutions).where(and(eq(resolutions.id, id), isNull(resolutions.deletedAt))).for("update");
  if (!row) throw new ResolutionError(NOT_FOUND);
  await requireRegister(actor, row.registerId, "write", tx);
  if (row.revision !== revision) throw new ResolutionError("Der Beschluss wurde zwischenzeitlich geändert. Bitte neu laden; deine Eingaben bleiben im Formular erhalten.");
  return { row, actor };
}

const FIELD_LABELS: [keyof ParsedInput, string][] = [
  ["title", "Titel"], ["body", "Beschlusstext"], ["decidedOn", "Beschlussdatum"], ["meetingLabel", "Sitzung"], ["votesYes", "Dafür"],
  ["votesNo", "Dagegen"], ["votesAbstain", "Enthaltungen"], ["effectiveFrom", "In Kraft ab"], ["isPublic", "Öffentlich"], ["internalNote", "Interne Notiz"],
];

export async function updateResolution(user: User, id: number, input: ResolutionInput, revision: number): Promise<void> {
  const existing = await resolutionForWrite(user, id);
  const values = await parseInput(user, input, existing);
  await db.transaction(async (tx) => {
    const { row, actor } = await lockResolution(tx, user, id, revision);
    if (row.repealedOn && values.effectiveFrom && values.effectiveFrom > row.repealedOn) throw new ResolutionError("Das Datum „In Kraft ab“ liegt nach dem Datum „Außer Kraft ab“.");
    const changed = FIELD_LABELS.filter(([key]) => row[key] !== values[key]).map(([, label]) => label);
    if (row.meetingId !== values.meetingId && !changed.includes("Sitzung")) changed.push("Sitzung");
    if (!changed.length) return;
    await tx.update(resolutions).set({ ...values, updatedBy: actor.id, updatedAt: new Date(), revision: sql`${resolutions.revision} + 1` }).where(eq(resolutions.id, id));
    await tx.insert(resolutionActivity).values({ resolutionId: id, userId: actor.id, type: "updated", detail: `Geändert: ${changed.join(", ")}.` });
  });
}

/** Setzt einen Beschluss außer Kraft (Datum vom Nutzer) oder ändert die Angaben dazu. */
export async function repealResolution(user: User, id: number, input: { repealedOn: unknown; note: unknown }, revision: number): Promise<void> {
  const repealedOn = dateField(input.repealedOn, "Außer Kraft ab");
  if (!repealedOn) throw new ResolutionError("Bitte das Datum eintragen, ab dem der Beschluss außer Kraft ist.");
  const note = sanitizeMultiLine(input.note).trim();
  if (note.length > 2000) throw new ResolutionError("Der Hinweis darf höchstens 2000 Zeichen haben.");
  await db.transaction(async (tx) => {
    const { row, actor } = await lockResolution(tx, user, id, revision);
    if (row.effectiveFrom && repealedOn < row.effectiveFrom) throw new ResolutionError("Das Datum „Außer Kraft ab“ liegt vor dem Datum „In Kraft ab“.");
    if (row.repealedOn === repealedOn && (row.repealNote ?? "") === note) return;
    await tx.update(resolutions).set({ repealedOn, repealNote: note || null, updatedBy: actor.id, updatedAt: new Date(), revision: sql`${resolutions.revision} + 1` }).where(eq(resolutions.id, id));
    await tx.insert(resolutionActivity).values({
      resolutionId: id, userId: actor.id, type: row.repealedOn ? "repeal_changed" : "repealed",
      detail: row.repealedOn ? `Außer-Kraft-Angaben geändert: ab ${de(repealedOn)}${note ? ` (${note})` : ""}.` : `Außer Kraft gesetzt ab ${de(repealedOn)}${note ? ` (${note})` : ""}.`,
    });
  });
}

export async function reinstateResolution(user: User, id: number, revision: number): Promise<void> {
  await db.transaction(async (tx) => {
    const { row, actor } = await lockResolution(tx, user, id, revision);
    if (!row.repealedOn) return;
    await tx.update(resolutions).set({ repealedOn: null, repealNote: null, updatedBy: actor.id, updatedAt: new Date(), revision: sql`${resolutions.revision} + 1` }).where(eq(resolutions.id, id));
    await tx.insert(resolutionActivity).values({ resolutionId: id, userId: actor.id, type: "reinstated", detail: `Wieder in Kraft gesetzt (bisher außer Kraft ab ${de(row.repealedOn)}).` });
  });
}
