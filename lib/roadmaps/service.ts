// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Schreibzugriffe auf Vorhaben. Jede Änderung sperrt das Vorhaben, prüft Konto und Rechte
// innerhalb der Transaktion erneut und schreibt ihren Verlaufseintrag gemeinsam mit den Daten.
import { and, asc, eq, inArray, isNull, max } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  groups, roadmapAccess, roadmapActivity, roadmapGoalAssignees, roadmapGoalComments, roadmapGoals, roadmapGoalSteps,
  roadmaps, roadmapSections, users, type Roadmap, type RoadmapGoal, type User,
} from "@/lib/db/schema";
import { parseAccessLevel } from "@/lib/access-level";
import { todayInBerlin } from "@/lib/dates";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";
import { requireRoadmap, roadmapMembers, RoadmapError, type RoadmapLevel } from "./access";
import {
  dateShifter, formatDay, formatPeriod, GOAL_STATUS_LABELS, isDay, isGoalStatus, MAX_GOALS, MAX_SECTIONS, MAX_STEPS,
  SECTION_PRESETS, suggestSections, type SectionPreset,
} from "./model";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const validId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647;

function line(value: unknown, label: string, limit: number): string {
  const text = sanitizeSingleLine(value);
  if (!text) throw new RoadmapError(`${label} fehlt.`);
  if (text.length > limit) throw new RoadmapError(`${label} darf höchstens ${limit} Zeichen lang sein.`);
  return text;
}
function text(value: unknown, label: string, limit: number): string | null {
  const result = sanitizeMultiLine(value);
  if (result.length > limit) throw new RoadmapError(`${label} darf höchstens ${limit.toLocaleString("de-DE")} Zeichen lang sein.`);
  return result || null;
}
function day(value: unknown, label: string): string | null {
  if (value == null || value === "") return null;
  if (!isDay(value)) throw new RoadmapError(`${label}: Bitte ein gültiges Datum wählen.`);
  return value;
}
function period(startsOn: unknown, endsOn: unknown): { startsOn: string | null; endsOn: string | null } {
  const result = { startsOn: day(startsOn, "Beginn"), endsOn: day(endsOn, "Ende") };
  if (result.startsOn && result.endsOn && result.startsOn > result.endsOn) throw new RoadmapError("Das Ende liegt vor dem Beginn.");
  return result;
}

async function liveUser(tx: Tx, user: User): Promise<User> {
  const [row] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
  if (!row?.isActive) throw new RoadmapError("Kein aktives Konto.");
  return row;
}

/** Sperrt das Vorhaben und prüft die Rechte mit dem aktuellen Stand. */
async function change<T>(user: User, roadmapId: number, required: RoadmapLevel, work: (tx: Tx, context: { actor: User; roadmap: Roadmap }) => Promise<T>): Promise<T> {
  if (!validId(roadmapId)) throw new RoadmapError("Kein Zugriff auf dieses Vorhaben.");
  return db.transaction(async (tx) => {
    await tx.select({ id: roadmaps.id }).from(roadmaps).where(eq(roadmaps.id, roadmapId)).for("update");
    const actor = await liveUser(tx, user);
    const { roadmap } = await requireRoadmap(actor, roadmapId, required, tx);
    return work(tx, { actor, roadmap });
  });
}

/** Wie `change`, zusätzlich mit gesperrtem, aktivem Ziel. */
async function changeGoal<T>(user: User, goalId: number, work: (tx: Tx, context: { actor: User; roadmap: Roadmap; goal: RoadmapGoal }) => Promise<T>): Promise<T> {
  const [identity] = validId(goalId) ? await db.select({ roadmapId: roadmapGoals.roadmapId }).from(roadmapGoals).where(eq(roadmapGoals.id, goalId)) : [];
  if (!identity) throw new RoadmapError("Das Ziel ist nicht mehr verfügbar.");
  return change(user, identity.roadmapId, "write", async (tx, context) => {
    const [goal] = await tx.select().from(roadmapGoals).where(and(eq(roadmapGoals.id, goalId), isNull(roadmapGoals.deletedAt))).for("update");
    if (!goal) throw new RoadmapError("Das Ziel ist nicht mehr verfügbar.");
    return work(tx, { ...context, goal });
  });
}

async function log(tx: Tx, roadmapId: number, userId: number, type: string, detail: string, goal?: { id: number; title: string }) {
  await tx.insert(roadmapActivity).values({ roadmapId, userId, type, detail, goalId: goal?.id ?? null, goalTitle: goal?.title ?? null });
}
const touch = (tx: Tx, goalId: number) => tx.update(roadmapGoals).set({ updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));

async function sectionName(tx: Tx, roadmapId: number, sectionId: number | null): Promise<string> {
  if (sectionId == null) return "Ohne Abschnitt";
  const [row] = await tx.select({ name: roadmapSections.name }).from(roadmapSections).where(and(eq(roadmapSections.id, sectionId), eq(roadmapSections.roadmapId, roadmapId)));
  if (!row) throw new RoadmapError("Der Abschnitt ist nicht mehr verfügbar.");
  return row.name;
}
async function nextGoalPosition(tx: Tx, roadmapId: number): Promise<number> {
  const [row] = await tx.select({ value: max(roadmapGoals.position) }).from(roadmapGoals).where(eq(roadmapGoals.roadmapId, roadmapId));
  return (row?.value ?? -1) + 1;
}

// --- Vorhaben ----------------------------------------------------------------

export type RoadmapInput = { name: unknown; description: unknown; startsOn: unknown; endsOn: unknown };

export async function createRoadmap(user: User, input: RoadmapInput & { preset?: unknown }): Promise<number> {
  const values = { name: line(input.name, "Der Name", 120), description: text(input.description, "Die Beschreibung", 2000), ...period(input.startsOn, input.endsOn) };
  const preset = (SECTION_PRESETS as readonly unknown[]).includes(input.preset) ? (input.preset as SectionPreset) : "none";
  if (preset !== "none" && (!values.startsOn || !values.endsOn)) throw new RoadmapError("Für vorgeschlagene Abschnitte bitte Beginn und Ende angeben.");
  return db.transaction(async (tx) => {
    const actor = await liveUser(tx, user);
    const [row] = await tx.insert(roadmaps).values({ ...values, ownerId: actor.id }).returning({ id: roadmaps.id });
    const drafts = suggestSections(preset, values.startsOn, values.endsOn);
    if (drafts.length) await tx.insert(roadmapSections).values(drafts.map((draft, position) => ({ ...draft, roadmapId: row.id, position })));
    await log(tx, row.id, actor.id, "created", "Vorhaben angelegt.");
    return row.id;
  });
}

export async function updateRoadmap(user: User, id: number, input: RoadmapInput): Promise<void> {
  const values = { name: line(input.name, "Der Name", 120), description: text(input.description, "Die Beschreibung", 2000), ...period(input.startsOn, input.endsOn) };
  await change(user, id, "manage", async (tx, { actor, roadmap }) => {
    const changes = [
      roadmap.name !== values.name && `Name: „${roadmap.name}“ → „${values.name}“`,
      roadmap.description !== values.description && "Beschreibung geändert",
      (roadmap.startsOn !== values.startsOn || roadmap.endsOn !== values.endsOn) && `Zeitraum: ${formatPeriod(values.startsOn, values.endsOn) || "ohne Angabe"}`,
    ].filter(Boolean);
    if (!changes.length) return;
    await tx.update(roadmaps).set(values).where(eq(roadmaps.id, id));
    await log(tx, id, actor.id, "updated", `${changes.join("; ")}.`);
  });
}

export type DuplicateInput = { name: unknown; startsOn: unknown; onlyOpen?: unknown };

/**
 * Kopiert Abschnitte, Ziele und Unterpunkte in ein neues eigenes Vorhaben. Alles beginnt
 * wieder bei „Geplant“; Verantwortliche, Ergebnisse, Kommentare, Verlauf und Freigaben
 * bleiben beim Original. Mit neuem Beginn wandern alle Termine mit, sonst entfallen sie.
 */
export async function duplicateRoadmap(user: User, id: number, input: DuplicateInput): Promise<number> {
  const name = line(input.name, "Der Name", 120), startsOn = day(input.startsOn, "Neuer Beginn"), onlyOpen = input.onlyOpen === true;
  return db.transaction(async (tx) => {
    await tx.select({ id: roadmaps.id }).from(roadmaps).where(validId(id) ? eq(roadmaps.id, id) : eq(roadmaps.id, -1)).for("share");
    const actor = await liveUser(tx, user);
    const { roadmap } = await requireRoadmap(actor, id, "read", tx);
    if (startsOn && !roadmap.startsOn) throw new RoadmapError("Das ursprüngliche Vorhaben hat keinen Beginn. Termine lassen sich deshalb nicht mitverschieben; bitte den neuen Beginn leer lassen.");
    const shift = startsOn && roadmap.startsOn ? dateShifter(roadmap.startsOn, startsOn) : null;
    const move = (value: string | null) => {
      const moved = value && shift ? shift(value) : null;
      if (moved && !isDay(moved)) throw new RoadmapError("Mit diesem Beginn liegen Termine außerhalb des zulässigen Kalenders.");
      return moved;
    };
    const [copy] = await tx.insert(roadmaps).values({ name, description: roadmap.description, startsOn: move(roadmap.startsOn), endsOn: move(roadmap.endsOn), ownerId: actor.id }).returning({ id: roadmaps.id });
    const sections = await tx.select().from(roadmapSections).where(eq(roadmapSections.roadmapId, id)).orderBy(asc(roadmapSections.position), asc(roadmapSections.id));
    const sectionIds = new Map<number, number>();
    for (const [position, section] of sections.entries()) {
      const [row] = await tx.insert(roadmapSections).values({ roadmapId: copy.id, name: section.name, startsOn: move(section.startsOn), endsOn: move(section.endsOn), position }).returning({ id: roadmapSections.id });
      sectionIds.set(section.id, row.id);
    }
    const goals = (await tx.select().from(roadmapGoals).where(and(eq(roadmapGoals.roadmapId, id), isNull(roadmapGoals.deletedAt))).orderBy(asc(roadmapGoals.position), asc(roadmapGoals.id)))
      .filter((goal) => !onlyOpen || goal.status === "planned" || goal.status === "active");
    const steps = goals.length ? await tx.select().from(roadmapGoalSteps).where(inArray(roadmapGoalSteps.goalId, goals.map((goal) => goal.id))).orderBy(asc(roadmapGoalSteps.position), asc(roadmapGoalSteps.id)) : [];
    for (const [position, goal] of goals.entries()) {
      const [row] = await tx.insert(roadmapGoals).values({ roadmapId: copy.id, sectionId: goal.sectionId == null ? null : sectionIds.get(goal.sectionId) ?? null, title: goal.title, description: goal.description, targetDate: move(goal.targetDate), position, createdBy: actor.id }).returning({ id: roadmapGoals.id });
      const own = steps.filter((step) => step.goalId === goal.id);
      if (own.length) await tx.insert(roadmapGoalSteps).values(own.map((step, index) => ({ goalId: row.id, title: step.title, position: index })));
    }
    await log(tx, copy.id, actor.id, "created", `Vorhaben als Kopie von „${roadmap.name}“ angelegt.`);
    return copy.id;
  });
}

// --- Freigaben ---------------------------------------------------------------

export async function grantRoadmapAccess(user: User, id: number, subject: { userId?: unknown; groupId?: unknown }, level: unknown): Promise<void> {
  const accessLevel = parseAccessLevel(level);
  if (!accessLevel) throw new RoadmapError("Bitte Lesend oder Lesend und schreibend wählen.");
  const userId = Number(subject.userId || 0), groupId = Number(subject.groupId || 0);
  if (validId(userId) === validId(groupId)) throw new RoadmapError("Bitte eine Person oder Gruppe auswählen.");
  await change(user, id, "manage", async (tx) => {
    if (validId(userId)) {
      const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.isSystem, false)));
      if (!target) throw new RoadmapError("Diese Person ist nicht verfügbar.");
      await tx.insert(roadmapAccess).values({ roadmapId: id, userId, accessLevel }).onConflictDoUpdate({ target: [roadmapAccess.roadmapId, roadmapAccess.userId], set: { accessLevel } });
    } else {
      const [target] = await tx.select({ id: groups.id }).from(groups).where(and(eq(groups.id, groupId), isNull(groups.deletedAt)));
      if (!target) throw new RoadmapError("Diese Gruppe ist nicht verfügbar.");
      await tx.insert(roadmapAccess).values({ roadmapId: id, groupId, accessLevel }).onConflictDoUpdate({ target: [roadmapAccess.roadmapId, roadmapAccess.groupId], set: { accessLevel } });
    }
  });
}

export async function changeRoadmapAccess(user: User, id: number, accessId: number, level: unknown | "remove"): Promise<void> {
  const accessLevel = level === "remove" ? null : parseAccessLevel(level);
  if (level !== "remove" && !accessLevel) throw new RoadmapError("Bitte Lesend oder Lesend und schreibend wählen.");
  if (!validId(accessId)) throw new RoadmapError("Die Freigabe ist nicht mehr vorhanden.");
  await change(user, id, "manage", async (tx) => {
    const target = and(eq(roadmapAccess.id, accessId), eq(roadmapAccess.roadmapId, id));
    if (accessLevel) await tx.update(roadmapAccess).set({ accessLevel }).where(target);
    else await tx.delete(roadmapAccess).where(target);
  });
}

// --- Abschnitte --------------------------------------------------------------

export type SectionInput = { name: unknown; startsOn: unknown; endsOn: unknown };

export async function createSection(user: User, roadmapId: number, input: SectionInput): Promise<number> {
  const values = { name: line(input.name, "Der Name", 120), ...period(input.startsOn, input.endsOn) };
  return change(user, roadmapId, "write", async (tx, { actor }) => {
    const rows = await tx.select({ id: roadmapSections.id, position: roadmapSections.position }).from(roadmapSections).where(eq(roadmapSections.roadmapId, roadmapId));
    if (rows.length >= MAX_SECTIONS) throw new RoadmapError(`Ein Vorhaben kann höchstens ${MAX_SECTIONS} Abschnitte haben.`);
    const [row] = await tx.insert(roadmapSections).values({ ...values, roadmapId, position: Math.max(-1, ...rows.map((r) => r.position)) + 1 }).returning({ id: roadmapSections.id });
    await log(tx, roadmapId, actor.id, "section", `Abschnitt „${values.name}“ angelegt.`);
    return row.id;
  });
}

export async function updateSection(user: User, roadmapId: number, sectionId: number, input: SectionInput): Promise<void> {
  const values = { name: line(input.name, "Der Name", 120), ...period(input.startsOn, input.endsOn) };
  await change(user, roadmapId, "write", async (tx, { actor }) => {
    const [row] = validId(sectionId) ? await tx.select().from(roadmapSections).where(and(eq(roadmapSections.id, sectionId), eq(roadmapSections.roadmapId, roadmapId))) : [];
    if (!row) throw new RoadmapError("Der Abschnitt ist nicht mehr verfügbar.");
    const changes = [
      row.name !== values.name && `umbenannt in „${values.name}“`,
      (row.startsOn !== values.startsOn || row.endsOn !== values.endsOn) && `Zeitraum: ${formatPeriod(values.startsOn, values.endsOn) || "ohne Angabe"}`,
    ].filter(Boolean);
    if (!changes.length) return;
    await tx.update(roadmapSections).set(values).where(eq(roadmapSections.id, sectionId));
    await log(tx, roadmapId, actor.id, "section", `Abschnitt „${row.name}“: ${changes.join("; ")}.`);
  });
}

export async function moveSection(user: User, roadmapId: number, sectionId: number, direction: "up" | "down"): Promise<void> {
  await change(user, roadmapId, "write", async (tx) => {
    const rows = await tx.select({ id: roadmapSections.id }).from(roadmapSections).where(eq(roadmapSections.roadmapId, roadmapId)).orderBy(asc(roadmapSections.position), asc(roadmapSections.id));
    const from = rows.findIndex((row) => row.id === sectionId), to = direction === "up" ? from - 1 : from + 1;
    if (from < 0 || to < 0 || to >= rows.length) return;
    [rows[from], rows[to]] = [rows[to], rows[from]];
    for (const [position, row] of rows.entries()) await tx.update(roadmapSections).set({ position }).where(eq(roadmapSections.id, row.id));
  });
}

/** Löscht nur den Abschnitt; seine Ziele stehen danach unter „Ohne Abschnitt“. */
export async function deleteSection(user: User, roadmapId: number, sectionId: number): Promise<void> {
  await change(user, roadmapId, "write", async (tx, { actor }) => {
    const name = await sectionName(tx, roadmapId, validId(sectionId) ? sectionId : -1);
    await tx.delete(roadmapSections).where(and(eq(roadmapSections.id, sectionId), eq(roadmapSections.roadmapId, roadmapId)));
    await log(tx, roadmapId, actor.id, "section", `Abschnitt „${name}“ gelöscht. Seine Ziele stehen jetzt unter „Ohne Abschnitt“.`);
  });
}

// --- Ziele -------------------------------------------------------------------

export type GoalInput = { title: unknown; description?: unknown; sectionId?: number | null; targetDate?: unknown; assigneeIds?: unknown };

async function resolveAssignees(tx: Tx, roadmap: Roadmap, ids: unknown): Promise<{ id: number; label: string }[]> {
  if (!Array.isArray(ids)) return [];
  const requested = new Set(ids.slice(0, 200).filter(validId));
  if (!requested.size) return [];
  const members = (await roadmapMembers(roadmap, tx)).filter((member) => requested.has(member.id));
  if (members.length !== requested.size) throw new RoadmapError("Verantwortlich können nur Personen mit Zugriff auf dieses Vorhaben sein.");
  return members.map((member) => ({ id: member.id, label: member.name || member.username }));
}

export async function createGoal(user: User, roadmapId: number, input: GoalInput): Promise<number> {
  const title = line(input.title, "Der Titel", 200), description = text(input.description, "Die Beschreibung", 10000), targetDate = day(input.targetDate, "Termin");
  const sectionId = input.sectionId ?? null;
  return change(user, roadmapId, "write", async (tx, { actor, roadmap }) => {
    const section = await sectionName(tx, roadmapId, sectionId);
    const count = await tx.$count(roadmapGoals, and(eq(roadmapGoals.roadmapId, roadmapId), isNull(roadmapGoals.deletedAt)));
    if (count >= MAX_GOALS) throw new RoadmapError(`Ein Vorhaben kann höchstens ${MAX_GOALS} Ziele haben.`);
    const assignees = await resolveAssignees(tx, roadmap, input.assigneeIds);
    const [row] = await tx.insert(roadmapGoals).values({ roadmapId, sectionId, title, description, targetDate, position: await nextGoalPosition(tx, roadmapId), createdBy: actor.id }).returning({ id: roadmapGoals.id });
    if (assignees.length) await tx.insert(roadmapGoalAssignees).values(assignees.map((person) => ({ goalId: row.id, userId: person.id })));
    await log(tx, roadmapId, actor.id, "goal_created", `Ziel angelegt${sectionId == null ? "" : ` in „${section}“`}.`, { id: row.id, title });
    return row.id;
  });
}

/** Titel, Beschreibung und Ergebnis; veraltete Entwürfe werden über die Revision abgewiesen. */
export async function updateGoalText(user: User, goalId: number, input: { title: unknown; description: unknown; result: unknown }, revision: number): Promise<void> {
  const title = line(input.title, "Der Titel", 200), description = text(input.description, "Die Beschreibung", 10000), result = text(input.result, "Das Ergebnis", 10000);
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    if (goal.revision !== revision) throw new RoadmapError("Das Ziel wurde zwischenzeitlich geändert. Bitte neu laden; deine Eingaben bleiben bis dahin im Formular stehen.");
    const changes = [
      goal.title !== title && `Titel: „${goal.title}“ → „${title}“`,
      goal.description !== description && "Beschreibung geändert",
      goal.result !== result && (result ? "Ergebnis festgehalten" : "Ergebnis entfernt"),
    ].filter(Boolean);
    if (!changes.length) return;
    await tx.update(roadmapGoals).set({ title, description, result, revision: goal.revision + 1, updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));
    await log(tx, goal.roadmapId, actor.id, "goal_text", `${changes.join("; ")}.`, { id: goalId, title });
  });
}

export async function setGoalStatus(user: User, goalId: number, status: unknown): Promise<void> {
  if (!isGoalStatus(status)) throw new RoadmapError("Ungültiger Status.");
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    if (goal.status === status) return;
    await tx.update(roadmapGoals).set({ status, doneOn: status === "done" ? todayInBerlin() : null, updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));
    await log(tx, goal.roadmapId, actor.id, "goal_status", `Status: ${GOAL_STATUS_LABELS[goal.status]} → ${GOAL_STATUS_LABELS[status]}.`, goal);
  });
}

/** Fortschritt in ganzen Prozent, unabhängig vom Status; erreichte Ziele zählen ohnehin als 100 %. */
export async function setGoalProgress(user: User, goalId: number, value: unknown): Promise<void> {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100) throw new RoadmapError("Bitte eine ganze Zahl zwischen 0 und 100 eingeben.");
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    if (goal.status === "done") throw new RoadmapError("Erreichte Ziele zählen immer als 100 %.");
    if (goal.progress === value) return;
    await tx.update(roadmapGoals).set({ progress: value, updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));
    await log(tx, goal.roadmapId, actor.id, "goal_progress", `Fortschritt: ${goal.progress} % → ${value} %.`, goal);
  });
}

export async function setGoalDate(user: User, goalId: number, value: unknown): Promise<void> {
  const targetDate = day(value, "Termin");
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    if (goal.targetDate === targetDate) return;
    await tx.update(roadmapGoals).set({ targetDate, updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));
    await log(tx, goal.roadmapId, actor.id, "goal_date", targetDate ? `Termin: ${goal.targetDate ? `${formatDay(goal.targetDate)} → ` : ""}${formatDay(targetDate)}.` : "Termin entfernt.", goal);
  });
}

export async function setGoalAssignees(user: User, goalId: number, ids: unknown): Promise<void> {
  if (!Array.isArray(ids)) throw new RoadmapError("Ungültige Auswahl.");
  await changeGoal(user, goalId, async (tx, { actor, roadmap, goal }) => {
    const people = await resolveAssignees(tx, roadmap, ids);
    const before = (await tx.select({ id: roadmapGoalAssignees.userId }).from(roadmapGoalAssignees).where(eq(roadmapGoalAssignees.goalId, goalId))).map((row) => row.id);
    if (before.length === people.length && people.every((person) => before.includes(person.id))) return;
    await tx.delete(roadmapGoalAssignees).where(eq(roadmapGoalAssignees.goalId, goalId));
    if (people.length) await tx.insert(roadmapGoalAssignees).values(people.map((person) => ({ goalId, userId: person.id })));
    await touch(tx, goalId);
    await log(tx, goal.roadmapId, actor.id, "goal_assignees", people.length ? `Verantwortlich: ${people.map((person) => person.label).join(", ")}.` : "Niemand mehr verantwortlich.", goal);
  });
}

/**
 * Verschiebt ein Ziel in einen Abschnitt (null = ohne) und übernimmt dessen Reihenfolge.
 * Unbekannte IDs werden ignoriert, inzwischen hinzugekommene Ziele hängen hinten an.
 */
export async function moveGoal(user: User, goalId: number, sectionId: number | null, orderedIds?: unknown): Promise<void> {
  if (sectionId !== null && !validId(sectionId)) throw new RoadmapError("Der Abschnitt ist nicht mehr verfügbar.");
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    const name = await sectionName(tx, goal.roadmapId, sectionId);
    const others = (await tx.select({ id: roadmapGoals.id }).from(roadmapGoals)
      .where(and(eq(roadmapGoals.roadmapId, goal.roadmapId), isNull(roadmapGoals.deletedAt), sectionId === null ? isNull(roadmapGoals.sectionId) : eq(roadmapGoals.sectionId, sectionId)))
      .orderBy(asc(roadmapGoals.position), asc(roadmapGoals.id))).map((row) => row.id).filter((id) => id !== goalId);
    const known = new Set([goalId, ...others]);
    const requested = [...new Set((Array.isArray(orderedIds) ? orderedIds : []).filter((id): id is number => known.has(id)))];
    const order = [...requested, ...others.filter((id) => !requested.includes(id)), ...(requested.includes(goalId) ? [] : [goalId])];
    if (goal.sectionId !== sectionId) {
      await tx.update(roadmapGoals).set({ sectionId, updatedAt: new Date() }).where(eq(roadmapGoals.id, goalId));
      await log(tx, goal.roadmapId, actor.id, "goal_section", `Verschoben nach „${name}“.`, goal);
    }
    for (const [position, id] of order.entries()) await tx.update(roadmapGoals).set({ position }).where(eq(roadmapGoals.id, id));
  });
}

// --- Unterpunkte -------------------------------------------------------------

export async function addStep(user: User, goalId: number, value: unknown): Promise<void> {
  const title = line(value, "Der Unterpunkt", 300);
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    const rows = await tx.select({ position: roadmapGoalSteps.position }).from(roadmapGoalSteps).where(eq(roadmapGoalSteps.goalId, goalId));
    if (rows.length >= MAX_STEPS) throw new RoadmapError(`Ein Ziel kann höchstens ${MAX_STEPS} Unterpunkte haben.`);
    await tx.insert(roadmapGoalSteps).values({ goalId, title, position: Math.max(-1, ...rows.map((row) => row.position)) + 1 });
    await touch(tx, goalId);
    await log(tx, goal.roadmapId, actor.id, "step", `Unterpunkt „${title}“ hinzugefügt.`, goal);
  });
}

export async function updateStep(user: User, goalId: number, stepId: number, input: { done?: unknown; title?: unknown }): Promise<void> {
  const title = input.title === undefined ? undefined : line(input.title, "Der Unterpunkt", 300);
  const done = typeof input.done === "boolean" ? input.done : undefined;
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    const [step] = validId(stepId) ? await tx.select().from(roadmapGoalSteps).where(and(eq(roadmapGoalSteps.id, stepId), eq(roadmapGoalSteps.goalId, goalId))) : [];
    if (!step) throw new RoadmapError("Der Unterpunkt ist nicht mehr vorhanden.");
    const renamed = title !== undefined && title !== step.title, toggled = done !== undefined && done !== step.done;
    if (!renamed && !toggled) return;
    await tx.update(roadmapGoalSteps).set({ ...(renamed ? { title } : {}), ...(toggled ? { done } : {}) }).where(eq(roadmapGoalSteps.id, stepId));
    await touch(tx, goalId);
    if (renamed) await log(tx, goal.roadmapId, actor.id, "step", `Unterpunkt „${step.title}“ umbenannt in „${title}“.`, goal);
    if (toggled) await log(tx, goal.roadmapId, actor.id, "step", `Unterpunkt „${title ?? step.title}“ ${done ? "erledigt" : "wieder offen"}.`, goal);
  });
}

export async function removeStep(user: User, goalId: number, stepId: number): Promise<void> {
  await changeGoal(user, goalId, async (tx, { actor, goal }) => {
    const [step] = validId(stepId) ? await tx.delete(roadmapGoalSteps).where(and(eq(roadmapGoalSteps.id, stepId), eq(roadmapGoalSteps.goalId, goalId))).returning() : [];
    if (!step) return;
    await touch(tx, goalId);
    await log(tx, goal.roadmapId, actor.id, "step", `Unterpunkt „${step.title}“ entfernt.`, goal);
  });
}

export async function reorderSteps(user: User, goalId: number, orderedIds: unknown): Promise<void> {
  await changeGoal(user, goalId, async (tx) => {
    const rows = (await tx.select({ id: roadmapGoalSteps.id }).from(roadmapGoalSteps).where(eq(roadmapGoalSteps.goalId, goalId)).orderBy(asc(roadmapGoalSteps.position), asc(roadmapGoalSteps.id))).map((row) => row.id);
    const requested = [...new Set((Array.isArray(orderedIds) ? orderedIds : []).filter((id): id is number => rows.includes(id)))];
    for (const [position, id] of [...requested, ...rows.filter((id) => !requested.includes(id))].entries()) await tx.update(roadmapGoalSteps).set({ position }).where(eq(roadmapGoalSteps.id, id));
  });
}

// --- Kommentare --------------------------------------------------------------

export async function addComment(user: User, goalId: number, value: unknown): Promise<void> {
  const body = text(value, "Der Kommentar", 5000);
  if (!body) throw new RoadmapError("Bitte einen Kommentar eingeben.");
  await changeGoal(user, goalId, async (tx, { actor }) => {
    await tx.insert(roadmapGoalComments).values({ goalId, userId: actor.id, body });
  });
}

/** Eigene Kommentare; Eigentümer und Admins dürfen alle löschen. */
export async function deleteComment(user: User, goalId: number, commentId: number): Promise<void> {
  await changeGoal(user, goalId, async (tx, { actor, roadmap }) => {
    const [comment] = validId(commentId) ? await tx.select().from(roadmapGoalComments).where(and(eq(roadmapGoalComments.id, commentId), eq(roadmapGoalComments.goalId, goalId))) : [];
    if (!comment) return;
    if (comment.userId !== actor.id) await requireRoadmap(actor, roadmap.id, "manage", tx);
    await tx.delete(roadmapGoalComments).where(eq(roadmapGoalComments.id, commentId));
  });
}
