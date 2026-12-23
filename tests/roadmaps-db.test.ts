// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Vorhaben: Rechte, Freigaben, Ziele, Unterpunkte, Kommentare, Verlauf, Duplizieren, Eigentum und Papierkorb.
// Nur gegen eine isolierte, migrierte Testdatenbank.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import type { User } from "../lib/db/schema";
import { addDays, progressOf, type RoadmapPerson } from "../lib/roadmaps/model";
import { todayInBerlin } from "../lib/dates";
import { accessibleRoadmaps, requireRoadmap, RoadmapError, roadmapMembers } from "../lib/roadmaps/access";
import * as service from "../lib/roadmaps/service";
import { loadGoal, loadMyGoals, loadRoadmap, loadRoadmapTiles } from "../lib/roadmaps/query";
import { buildRoadmapPdf } from "../lib/roadmaps/pdf";
import { changeOwnership } from "../lib/board-ownership";
import { savePersonalOrder } from "../lib/board-order";
import { moveToTrash, purgeTrashEntry, restoreTrashEntry, TrashError } from "../lib/trash";

const suffix = randomUUID().slice(0, 8);
let admin: User, owner: User, writer: User, reader: User, outsider: User;
const denied = (work: Promise<unknown>) => assert.rejects(work, RoadmapError);
const user = async (name: string, role: User["role"] = "user") => (await db.insert(s.users).values({ username: `rm-${name}-${suffix}`, role }).returning())[0];
const entryId = async (kind: string, id: number) => (await db.select({ id: s.trashEntries.id }).from(s.trashEntries).where(and(eq(s.trashEntries.kind, kind as never), eq(s.trashEntries.entityId, id), eq(s.trashEntries.state, "trashed"))))[0].id;
const plan = (overrides: Record<string, unknown> = {}) => ({ name: `Legislatur ${suffix}`, description: "", startsOn: "2026-10-01", endsOn: "2027-09-30", preset: "semester", ...overrides });
const titles = async (viewer: User, id: number) => (await loadRoadmap(viewer, id)).goals.map((goal) => goal.title);

before(async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  [admin, owner, writer, reader, outsider] = [await user("admin", "admin"), await user("owner"), await user("writer"), await user("reader"), await user("out")];
});
after(() => pool.end());

test("everyone creates private plans; grants, groups and accounts decide access live", async () => {
  const id = await service.createRoadmap(owner, plan());
  const detail = await loadRoadmap(owner, id);
  assert.deepEqual(detail.sections.map((section) => section.name), ["Wintersemester 2026/27", "Sommersemester 2027"]);
  assert.equal(detail.level, "manage");
  await denied(loadRoadmap(outsider, id));
  assert.equal((await loadRoadmap(admin, id)).level, "manage");
  await assert.rejects(service.createRoadmap(owner, plan({ name: "  " })), /Name fehlt/);
  await assert.rejects(service.createRoadmap(owner, plan({ startsOn: "2027-10-01" })), /Ende liegt vor/);
  await assert.rejects(service.createRoadmap(owner, plan({ endsOn: "" })), /Beginn und Ende/);

  await denied(service.grantRoadmapAccess(outsider, id, { userId: outsider.id }, "write"));
  await service.grantRoadmapAccess(owner, id, { userId: reader.id }, "read");
  const [group] = await db.insert(s.groups).values({ name: `RM ${suffix}` }).returning();
  await db.insert(s.userGroups).values([{ userId: writer.id, groupId: group.id }, { userId: reader.id, groupId: group.id }]);
  await service.grantRoadmapAccess(owner, id, { groupId: group.id }, "write");
  assert.equal((await requireRoadmap(reader, id)).level, "write");
  assert.equal((await requireRoadmap(writer, id)).level, "write");
  await moveToTrash(admin, "group", group.id, "LÖSCHEN", { entityName: group.name });
  assert.equal((await requireRoadmap(reader, id)).level, "read");
  await denied(requireRoadmap(writer, id));
  await denied(service.createGoal(outsider, id, { title: "x" }));
  await denied(service.updateRoadmap(reader, id, plan()));
  await assert.rejects(service.grantRoadmapAccess(owner, id, { userId: reader.id }, "manage"), /Lesend/);
  await assert.rejects(service.grantRoadmapAccess(owner, id, {}, "read"), /auswählen/);
  const [row] = await db.select().from(s.roadmapAccess).where(and(eq(s.roadmapAccess.roadmapId, id), eq(s.roadmapAccess.userId, reader.id)));
  await service.changeRoadmapAccess(owner, id, row.id, "remove");
  await denied(loadRoadmap(reader, id));
  await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, owner.id));
  await assert.rejects(service.createGoal(owner, id, { title: "x" }), /Kein aktives Konto/);
  await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, owner.id));
});

test("writers maintain goals; readers only look", async () => {
  const id = await service.createRoadmap(owner, plan({ name: `Arbeit ${suffix}` }));
  await service.grantRoadmapAccess(owner, id, { userId: writer.id }, "write");
  await service.grantRoadmapAccess(owner, id, { userId: reader.id }, "read");
  const [winter, summer] = (await loadRoadmap(owner, id)).sections;
  const a = await service.createGoal(writer, id, { title: "A", sectionId: winter.id, assigneeIds: [reader.id] });
  const b = await service.createGoal(writer, id, { title: "B", sectionId: winter.id });
  const c = await service.createGoal(writer, id, { title: "C\u0000", targetDate: "2027-02-01" });
  await assert.rejects(service.createGoal(writer, id, { title: "D", assigneeIds: [outsider.id] }), /mit Zugriff/);
  await assert.rejects(service.createGoal(writer, id, { title: "D", sectionId: 999999 }), /Abschnitt/);
  await assert.rejects(service.createGoal(writer, id, { title: "D", targetDate: "2027-02-30" }), /gültiges Datum/);
  for (const attempt of [() => service.createGoal(reader, id, { title: "x" }), () => service.setGoalStatus(reader, a, "done"), () => service.setGoalProgress(reader, a, 10), () => service.addStep(reader, a, "x"), () => service.addComment(reader, a, "x"), () => service.moveGoal(reader, a, null), () => service.createSection(reader, id, { name: "x", startsOn: "", endsOn: "" })]) await denied(attempt());
  await assert.rejects(moveToTrash(reader, "roadmap_goal", a, "LÖSCHEN"), TrashError);

  await service.setGoalStatus(writer, a, "done");
  assert.equal((await loadGoal(reader, a)).goal.doneOn, todayInBerlin());
  await service.setGoalStatus(writer, a, "active");
  assert.equal((await loadGoal(reader, a)).goal.doneOn, null);
  await assert.rejects(service.setGoalStatus(writer, a, "fertig"), /Status/);

  await service.setGoalProgress(writer, a, 45);
  await service.setGoalProgress(writer, a, 45);
  for (const wrong of [-1, 101, 1.5, "45", null]) await assert.rejects(service.setGoalProgress(writer, a, wrong), /zwischen 0 und 100/);
  assert.deepEqual(progressOf((await loadRoadmap(reader, id)).goals).percent, 15);
  await service.setGoalStatus(writer, a, "done");
  await assert.rejects(service.setGoalProgress(writer, a, 50), /immer als 100/);
  await service.setGoalStatus(writer, a, "active");
  assert.equal((await loadGoal(reader, a)).goal.progress, 45);
  assert.deepEqual((await loadRoadmap(reader, id)).activity.filter((entry) => entry.detail?.startsWith("Fortschritt")).map((entry) => entry.detail), ["Fortschritt: 0 % → 45 %."]);

  await service.moveGoal(writer, c, winter.id, [c, b, a, 123456]);
  assert.deepEqual((await loadRoadmap(writer, id)).goals.filter((goal) => goal.sectionId === winter.id).map((goal) => goal.title), ["C", "B", "A"]);
  await service.moveGoal(writer, b, summer.id);
  await service.deleteSection(writer, id, summer.id);
  assert.equal((await loadGoal(writer, b)).goal.sectionId, null);

  const { goal } = await loadGoal(writer, a);
  await service.updateGoalText(writer, a, { title: "A neu", description: "Text", result: "" }, goal.revision);
  await assert.rejects(service.updateGoalText(owner, a, { title: "veraltet", description: "", result: "" }, goal.revision), /zwischenzeitlich/);

  await service.addStep(writer, a, "eins"); await service.addStep(writer, a, "zwei");
  let steps = (await loadGoal(writer, a)).steps;
  await service.updateStep(writer, a, steps[0].id, { done: true });
  await service.reorderSteps(writer, a, [steps[1].id, steps[0].id]);
  steps = (await loadGoal(writer, a)).steps;
  assert.deepEqual(steps.map((step) => [step.title, step.done]), [["zwei", false], ["eins", true]]);
  await assert.rejects(service.updateStep(writer, b, steps[0].id, { done: true }), /nicht mehr vorhanden/);
  await service.removeStep(writer, a, steps[0].id);

  await service.addComment(owner, a, "Hallo\nWelt"); await service.addComment(writer, a, "Zweiter");
  const comments = (await loadGoal(writer, a)).comments;
  assert.deepEqual(comments.map((comment) => comment.mine), [false, true]);
  await denied(service.deleteComment(writer, a, comments[0].id));
  await service.deleteComment(owner, a, comments[1].id);
  assert.equal((await loadGoal(writer, a)).comments.length, 1);

  const mine = await loadMyGoals(reader);
  assert.deepEqual(mine.map((entry) => [entry.title, entry.due, entry.exact, entry.stepsDone, entry.stepsTotal, entry.progress]), [["A neu", "2027-03-31", false, 1, 1, 45]]);
  const history = (await loadRoadmap(reader, id)).activity;
  assert.ok(history.some((entry) => entry.detail === "Status: Geplant → Erreicht." && entry.goalId === a));
  assert.equal(new TextDecoder().decode((await buildRoadmapPdf(reader, id)).bytes.slice(0, 5)), "%PDF-");
  await denied(buildRoadmapPdf(outsider, id));

  // Ohne Zugriff verschwinden Verantwortung und eigene Aufgabe, die Zuordnung bleibt gespeichert.
  const [grant] = await db.select().from(s.roadmapAccess).where(and(eq(s.roadmapAccess.roadmapId, id), eq(s.roadmapAccess.userId, reader.id)));
  await service.changeRoadmapAccess(owner, id, grant.id, "remove");
  assert.deepEqual(await loadMyGoals(reader), []);
  assert.deepEqual((await loadGoal(owner, a)).assigneeIds, []);
  assert.ok(!(await roadmapMembers({ id, ownerId: owner.id })).some((person: RoadmapPerson) => person.id === reader.id));
});

test("parallel changes neither lose goals nor deadlock", async () => {
  const id = await service.createRoadmap(owner, plan({ name: `Parallel ${suffix}`, preset: "none" }));
  await Promise.all(Array.from({ length: 8 }, (_, index) => service.createGoal(owner, id, { title: `G${index}` })));
  const goals = (await loadRoadmap(owner, id)).goals.map((goal) => goal.id);
  const section = await service.createSection(owner, id, { name: "S", startsOn: "", endsOn: "" });
  await Promise.all([...goals.map((goal) => service.moveGoal(owner, goal, section, goals)), service.setGoalStatus(admin, goals[0], "active"), service.updateRoadmap(admin, id, plan({ name: `Parallel neu ${suffix}` }))]);
  const rows = await db.select().from(s.roadmapGoals).where(eq(s.roadmapGoals.roadmapId, id));
  assert.equal(new Set(rows.map((row) => row.position)).size, 8);
  assert.ok(rows.every((row) => row.sectionId === section));
});

test("duplicates start fresh, shift dates and belong to the copying person", async () => {
  const id = await service.createRoadmap(owner, plan({ name: `Vorlage ${suffix}` }));
  await service.grantRoadmapAccess(owner, id, { userId: reader.id }, "read");
  const [winter] = (await loadRoadmap(owner, id)).sections;
  const done = await service.createGoal(owner, id, { title: "Fertig", sectionId: winter.id, targetDate: "2027-01-15", assigneeIds: [owner.id] });
  await service.createGoal(owner, id, { title: "Offen" });
  await service.addStep(owner, done, "Schritt"); await service.addComment(owner, done, "intern");
  await service.updateStep(owner, done, (await loadGoal(owner, done)).steps[0].id, { done: true });
  await service.setGoalProgress(owner, done, 80); await service.setGoalStatus(owner, done, "done");

  const copy = await service.duplicateRoadmap(reader, id, { name: "Kopie", startsOn: "2027-10-01" });
  const detail = await loadRoadmap(reader, copy);
  assert.deepEqual([detail.level, detail.roadmap.ownerId, detail.roadmap.startsOn, detail.roadmap.endsOn], ["manage", reader.id, "2027-10-01", "2028-09-30"]);
  assert.deepEqual([detail.sections[0].startsOn, detail.sections[0].endsOn], ["2027-10-01", "2028-03-31"]);
  const [first] = detail.goals;
  assert.deepEqual([first.title, first.status, first.progress, first.doneOn, first.targetDate, first.stepsDone, first.stepsTotal, first.comments, first.assignees.length, first.sectionId], ["Fertig", "planned", 0, null, "2028-01-15", 0, 1, 0, 0, detail.sections[0].id]);
  await denied(loadRoadmap(owner, copy));
  const open = await service.duplicateRoadmap(owner, id, { name: "Nur offen", startsOn: "", onlyOpen: true });
  assert.deepEqual(await titles(owner, open), ["Offen"]);
  assert.equal((await loadRoadmap(owner, open)).roadmap.startsOn, null);
  await denied(service.duplicateRoadmap(outsider, id, { name: "x", startsOn: "" }));
});

test("co-owners, personal order and overview tiles", async () => {
  const past = await service.createRoadmap(owner, plan({ name: `Alt ${suffix}`, startsOn: "2020-01-01", endsOn: addDays(todayInBerlin(), -1), preset: "none" }));
  const id = await service.createRoadmap(owner, plan({ name: `Zwei ${suffix}`, preset: "none" }));
  await service.createGoal(owner, id, { title: "Zu spät", targetDate: "2020-01-01" });
  await changeOwnership(owner, "roadmap", id, writer.id, "add", "ERNENNEN");
  assert.equal((await requireRoadmap(writer, id, "manage")).level, "manage");
  await savePersonalOrder("roadmap", owner.id, [id, past], (await accessibleRoadmaps(owner)).map((row) => row.id));
  const tiles = await loadRoadmapTiles(owner);
  assert.deepEqual(tiles.slice(0, 2).map((tile) => tile.id), [id, past]);
  assert.deepEqual([tiles[0].overdue, tiles[0].own, tiles[0].shared], [1, true, false]);
  await denied(requireRoadmap(outsider, past));
});

test("recycle bin keeps goals and plans for 30 days and purges them completely", async () => {
  const name = `Papierkorb ${suffix}`, id = await service.createRoadmap(owner, plan({ name }));
  await service.grantRoadmapAccess(owner, id, { userId: writer.id }, "write");
  const [winter] = (await loadRoadmap(owner, id)).sections;
  const goal = await service.createGoal(owner, id, { title: "Weg", sectionId: winter.id });
  await service.addStep(owner, goal, "Schritt");
  await assert.rejects(moveToTrash(writer, "roadmap_goal", goal, "löschen bitte"), TrashError);
  await moveToTrash(writer, "roadmap_goal", goal, "LÖSCHEN");
  await denied(loadGoal(owner, goal));
  await denied(service.setGoalStatus(owner, goal, "done"));
  await assert.rejects(db.update(s.roadmapGoals).set({ title: "manipuliert" }).where(eq(s.roadmapGoals.id, goal)));
  const deletedEntry = (await loadRoadmap(owner, id)).activity.find((entry) => entry.detail.includes("Papierkorb"));
  assert.deepEqual([deletedEntry?.goalId, deletedEntry?.goalTitle], [null, "Weg"]);
  // Ein Abschnitt lässt sich löschen, obwohl ein gelöschtes Ziel darauf zeigt.
  await service.deleteSection(owner, id, winter.id);

  await assert.rejects(moveToTrash(writer, "roadmap", id, "LÖSCHEN", { entityName: name }), TrashError);
  await assert.rejects(moveToTrash(owner, "roadmap", id, "LÖSCHEN", { entityName: name.toLowerCase() }), TrashError);
  await moveToTrash(owner, "roadmap", id, "LÖSCHEN", { entityName: name });
  await denied(loadRoadmap(admin, id));
  await assert.rejects(db.insert(s.roadmapSections).values({ roadmapId: id, name: "x", position: 9 }));
  await assert.rejects(restoreTrashEntry(admin, await entryId("roadmap_goal", goal), "WIEDERHERSTELLEN"), /zugehörige Vorhaben/);
  await restoreTrashEntry(admin, await entryId("roadmap", id), "WIEDERHERSTELLEN");
  await restoreTrashEntry(admin, await entryId("roadmap_goal", goal), "WIEDERHERSTELLEN");
  const restored = await loadGoal(writer, goal);
  assert.deepEqual([restored.goal.title, restored.goal.sectionId, restored.steps.length], ["Weg", null, 1]);

  await moveToTrash(owner, "roadmap_goal", goal, "LÖSCHEN");
  await moveToTrash(owner, "roadmap", id, "LÖSCHEN", { entityName: name });
  await purgeTrashEntry(admin, await entryId("roadmap", id), "ENDGÜLTIG");
  assert.equal((await db.select().from(s.roadmaps).where(eq(s.roadmaps.id, id))).length, 0);
  assert.equal((await db.select().from(s.roadmapGoals).where(eq(s.roadmapGoals.roadmapId, id))).length, 0);
  assert.equal((await db.select().from(s.trashEntries).where(and(eq(s.trashEntries.kind, "roadmap_goal" as never), eq(s.trashEntries.entityId, goal), eq(s.trashEntries.state, "trashed")))).length, 0);
  assert.ok((await db.select().from(s.roadmaps).where(isNull(s.roadmaps.deletedAt))).length > 0);
});
