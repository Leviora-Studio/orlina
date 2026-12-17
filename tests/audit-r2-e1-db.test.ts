// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 2 (fork E1): closed meetings, reader transfers, cross-board finance
// TOPs, uniform not-found answers and the public resolution register.
// Only against an isolated, migrated test database.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import * as service from "../lib/meetings/service";
import { linkCardMeeting, cardMeetingInfo } from "../lib/meetings/card-links";
import { berlinInputDate } from "../lib/meetings/validation";
import { createRegister, createResolution, reinstateResolution, repealResolution, updateResolution } from "../lib/resolutions/service";
import { getPublicResolution, publicRegisters } from "../lib/resolutions/query";
import { moveToTrash, purgeTrashEntry, type TrashKind } from "../lib/trash";

after(() => pool.end());

const ISOLATED = /^\/orlina_workflows_(test|r2)_/;
const topic = { title: "Topic", description: "", motion: "", presenter: "", kind: "discussion", durationMinutes: 5, confidential: false, state: "scheduled", outcome: "" };
const meetingValues = (areaId: number, state = "planning") => ({ title: "Audit meeting", areaId, startsAt: berlinInputDate(new Date(Date.now() + 31 * 86400000)), submissionDeadline: berlinInputDate(new Date(Date.now() + 30 * 86400000)), location: "Room", chair: "Chair", state });

/** Test-only cleanup through the real recycle-bin purge (no guard is disabled). */
async function purge(kind: TrashKind, id: number, name?: string) {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const [admin] = await db.insert(s.users).values({ username: `cleanup-${randomUUID()}`, role: "admin" }).returning();
  try {
    const row = (await pool.query(`select * from ${kind === "meeting" ? "meetings" : kind === "topic" ? "meeting_topics" : kind === "meeting_area" ? "meeting_areas" : "resolution_registers"} where id=$1`, [id])).rows[0];
    if (!row) return;
    const entry = await moveToTrash(admin, kind, id, "LÖSCHEN", { ...(row.revision == null ? {} : { revision: row.revision }), ...(kind === "meeting_area" ? { areaName: name } : kind === "resolution_register" ? { entityName: name } : {}) });
    await purgeTrashEntry(admin, entry, "ENDGÜLTIG");
  } finally { await pool.query("delete from users where id=$1", [admin.id]); }
}

test("closed meetings, reader transfers, cross-board finance TOPs and uniform document answers", { timeout: 120_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const suffix = randomUUID().slice(0, 8);
  const [owner, writer, reader, boardWriter, outsider] = await db.insert(s.users).values(["owner", "writer", "reader", "boardwriter", "outsider"].map(role => ({ username: `r2e1-${role}-${suffix}` }))).returning();
  const [board, otherBoard, secretBoard] = await db.insert(s.boards).values([
    { name: `R2E1 applications ${suffix}`, isApplicationBoard: true, ownerId: owner.id },
    { name: `R2E1 other applications ${suffix}`, isApplicationBoard: true, ownerId: owner.id },
    { name: `R2E1 secret ${suffix}`, ownerId: outsider.id },
  ]).returning();
  const [open] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open" }).returning();
  const [otherOpen] = await db.insert(s.boardStatuses).values({ boardId: otherBoard.id, name: "Open" }).returning();
  const [secretOpen] = await db.insert(s.boardStatuses).values({ boardId: secretBoard.id, name: "Open" }).returning();
  await db.insert(s.boardAccess).values([{ boardId: board.id, userId: boardWriter.id, accessLevel: "write" }, { boardId: board.id, userId: reader.id, accessLevel: "read" }, { boardId: board.id, userId: writer.id, accessLevel: "write" }]);
  await db.insert(s.boardCardFields).values(["meeting", "number"].map(fieldKey => ({ boardId: board.id, fieldKey, visible: true })));
  const [card, card2] = await db.insert(s.cards).values([1, 2].map(i => ({ boardId: board.id, statusId: open.id, title: `R2E1 application ${i}`, applicant: "Synthetic", token: randomUUID() }))).returning();
  const [secretCard] = await db.insert(s.cards).values({ boardId: secretBoard.id, statusId: secretOpen.id, title: "SECRET", applicant: "Synthetic", token: randomUUID() }).returning();
  const [secretAttachment] = await db.insert(s.attachments).values({ cardId: secretCard.id, kind: "other", filename: "secret.pdf", path: "cards/none/secret.pdf", mime: "application/pdf", size: 10 }).returning();
  const [studentCard] = await db.insert(s.attachments).values({ cardId: card.id, kind: "student_card", filename: "id.pdf", path: "cards/none/id.pdf", mime: "application/pdf", size: 10 }).returning();
  const areas: { id: number; name: string }[] = [];
  const personalIds: number[] = [];
  try {
    const areaId = await service.saveArea(owner, null, `R2E1 area ${suffix}`, ""); areas.push({ id: areaId, name: `R2E1 area ${suffix}` });
    const boundId = await service.saveArea(owner, null, `R2E1 bound ${suffix}`, ""); areas.push({ id: boundId, name: `R2E1 bound ${suffix}` });
    const secretAreaId = await service.saveArea(outsider, null, `R2E1 secret area ${suffix}`, ""); areas.push({ id: secretAreaId, name: `R2E1 secret area ${suffix}` });
    await db.update(s.meetingAreas).set({ financeBoardId: otherBoard.id, financeTargetStatusId: otherOpen.id }).where(eq(s.meetingAreas.id, boundId));
    await service.saveAreaGrant(owner, areaId, "user", writer.id, "write");
    await service.saveAreaGrant(owner, areaId, "user", reader.id, "read");
    await service.saveAreaGrant(owner, boundId, "user", boardWriter.id, "read");
    await service.saveAreaGrant(owner, areaId, "user", boardWriter.id, "read");
    const meetingId = await service.saveMeeting(owner, null, meetingValues(areaId));
    const targetId = await service.saveMeeting(owner, null, { ...meetingValues(areaId), title: "Target" });
    const boundMeetingId = await service.saveMeeting(owner, null, meetingValues(boundId));
    const secretMeetingId = await service.saveMeeting(outsider, null, meetingValues(secretAreaId));
    const revision = async (id: number) => (await db.select().from(s.meetings).where(eq(s.meetings.id, id)))[0].revision;

    // ORL-R2-017: writers may close, but a closed meeting stays unchanged unless the management edits/reopens it.
    await service.saveMeeting(writer, meetingId, meetingValues(areaId, "closed"), await revision(meetingId));
    await assert.rejects(service.saveMeeting(writer, meetingId, { ...meetingValues(areaId, "closed"), title: "Rewritten history" }, await revision(meetingId)), /abgeschlossene Sitzung/);
    await assert.rejects(service.saveMeeting(writer, meetingId, meetingValues(areaId), await revision(meetingId)), /abgeschlossene Sitzung/);
    assert.equal((await db.select().from(s.meetings).where(eq(s.meetings.id, meetingId)))[0].title, "Audit meeting");
    await service.saveMeeting(owner, meetingId, { ...meetingValues(areaId, "closed"), title: "Corrected by management" }, await revision(meetingId));
    await service.saveMeeting(owner, meetingId, meetingValues(areaId), await revision(meetingId));
    // Live identity and grants inside the transaction: a stale session object does not win.
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, writer.id));
    await assert.rejects(service.saveMeeting(writer, meetingId, { ...meetingValues(areaId), title: "Deactivated" }, await revision(meetingId)), /Zugriff/);
    await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, writer.id));

    // ORL-R2-018 (1): a reader's personal topic keeps its card links privately, but the meeting copy gets none.
    const personal = await service.createTopic(reader, null, { ...topic, state: "proposed" });
    personalIds.push(personal);
    await service.linkTopicCard(reader, personal, card.id);
    const proposalId = await service.transferTopic(reader, personal, targetId, true);
    assert.equal((await db.select().from(s.meetingTopicCards).where(eq(s.meetingTopicCards.topicId, proposalId))).length, 0, "readers cannot attach cards to a meeting via transfer");
    assert.equal((await db.select().from(s.meetingTopicCards).where(eq(s.meetingTopicCards.topicId, personal))).length, 1);
    const writerPersonal = await service.createTopic(writer, null, { ...topic, state: "proposed" });
    personalIds.push(writerPersonal);
    await service.linkTopicCard(writer, writerPersonal, card2.id);
    const writerCopy = await service.transferTopic(writer, writerPersonal, targetId, true);
    assert.equal((await db.select().from(s.meetingTopicCards).where(eq(s.meetingTopicCards.topicId, writerCopy))).length, 1, "writers keep card references");

    // ORL-R2-018 (2): another board's committee agenda needs meeting write access; open areas keep the shortcut.
    await assert.rejects(linkCardMeeting(boardWriter, card.id, boundMeetingId, (await cardMeetingInfo(owner, card.id)).revision), /anderen Antragsboard/);
    assert.equal((await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.meetingId, boundMeetingId))).length, 0, "no finance TOP injected");
    await linkCardMeeting(boardWriter, card.id, meetingId, (await cardMeetingInfo(owner, card.id)).revision);
    assert.equal((await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId, meetingId), eq(s.meetingTopics.financeCardId, card.id)))).length, 1);
    await service.saveAreaGrant(owner, boundId, "user", boardWriter.id, "write");
    await linkCardMeeting(boardWriter, card.id, boundMeetingId, (await cardMeetingInfo(owner, card.id)).revision);
    assert.equal((await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId, boundMeetingId), eq(s.meetingTopics.financeCardId, card.id)))).length, 1);

    // ORL-R2-032: foreign, missing and unsuitable files share one answer.
    const writerTop = await service.createTopic(writer, meetingId, topic, card.id);
    for (const attachmentId of [secretAttachment.id, 2147483000, studentCard.id, 2 ** 40]) {
      await assert.rejects(service.copyCardDocument(writer, writerTop, attachmentId, true), (error: Error) => error.message === "Diese Datei kann nicht übernommen werden.");
    }
    const secretTop = await service.createTopic(outsider, secretMeetingId, topic);
    const [secretDoc] = await db.insert(s.meetingDocuments).values({ topicId: secretTop, filename: "secret.pdf", path: "meeting-topics/none/secret.pdf", mime: "application/pdf", size: 10 }).returning();
    for (const id of [secretDoc.id, 2147483000, 2 ** 40]) {
      await assert.rejects(service.removeMeetingDocument(writer, id), (error: Error) => error.message === "Datei nicht verfügbar.");
    }
    assert.equal((await db.select().from(s.meetingDocuments).where(eq(s.meetingDocuments.id, secretDoc.id))).length, 1);
  } finally {
    for (const id of personalIds) await purge("topic", id).catch(() => undefined);
    for (const area of areas) {
      for (const row of (await pool.query("select id from meetings where area_id=$1 order by id desc", [area.id])).rows) await purge("meeting", row.id).catch(() => undefined);
      await purge("meeting_area", area.id, area.name).catch(() => undefined);
    }
    await db.delete(s.cardMeetingLinks).where(inArray(s.cardMeetingLinks.cardId, [card.id, card2.id]));
    await db.delete(s.attachments).where(inArray(s.attachments.id, [secretAttachment.id, studentCard.id]));
    await db.delete(s.cards).where(inArray(s.cards.id, [card.id, card2.id, secretCard.id]));
    await db.delete(s.boards).where(inArray(s.boards.id, [board.id, otherBoard.id, secretBoard.id]));
    await db.delete(s.users).where(inArray(s.users.id, [owner.id, writer.id, reader.id, boardWriter.id, outsider.id]));
  }
});

test("resolution writes answer uniformly; the public register lists only published registers and columns", { timeout: 60_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const suffix = randomUUID().slice(0, 8);
  const [admin, writer, reader] = await db.insert(s.users).values([
    { username: `r2e1-res-admin-${suffix}`, role: "admin" as const }, { username: `r2e1-res-writer-${suffix}` }, { username: `r2e1-res-reader-${suffix}` },
  ]).returning();
  const numbering = { prefix: "B", separator: "-", padding: "2", code: "", next: "1" };
  const publicName = `R2E1 published ${suffix}`, internalName = `R2E1 internal only ${suffix}`;
  const published = await createRegister(admin, { name: publicName, description: "", numbering });
  const internal = await createRegister(admin, { name: internalName, description: "", numbering });
  try {
    await db.insert(s.resolutionRegisterAccess).values([{ registerId: internal, userId: reader.id, accessLevel: "read" }, { registerId: published, userId: writer.id, accessLevel: "write" }]);
    const base = { body: "Text", decidedOn: "2026-05-12", meeting: "", meetingLabel: "", votesYes: "", votesNo: "", votesAbstain: "", effectiveFrom: "", internalNote: "Nur intern" };
    const visible = await createResolution(admin, published, { ...base, title: "Public", isPublic: "on" });
    const hidden = await createResolution(admin, internal, { ...base, title: "Internal", isPublic: "" });

    // ORL-R2-038: register names without public resolutions never appear publicly.
    const listed = (await publicRegisters()).map(row => row.id);
    assert.ok(listed.includes(published));
    assert.ok(!listed.includes(internal));
    assert.ok((await publicRegisters([internal])).some(row => row.id === internal), "internal total register adds the readable registers");
    const row = await getPublicResolution(visible.id);
    assert.ok(row);
    for (const key of ["internalNote", "meetingId", "createdBy", "updatedBy", "isPublic", "deletedAt"]) assert.equal(key in row.resolution, false, `${key} is not public`);
    assert.equal(await getPublicResolution(hidden.id), null);

    // ORL-R2-032: missing and foreign resolutions share one answer; readers only learn about missing write access.
    for (const id of [hidden.id, 2147483000, 2 ** 40]) {
      await assert.rejects(updateResolution(writer, id, { ...base, title: "X", isPublic: "" }, 0), (error: Error) => error.message === "Beschluss nicht gefunden.");
      await assert.rejects(repealResolution(writer, id, { repealedOn: "2026-06-01", note: "" }, 0), (error: Error) => error.message === "Beschluss nicht gefunden.");
      await assert.rejects(reinstateResolution(writer, id, 0), (error: Error) => error.message === "Beschluss nicht gefunden.");
    }
    await assert.rejects(updateResolution(reader, hidden.id, { ...base, title: "X", isPublic: "" }, 0), /Kein Schreibzugriff/);
    await updateResolution(writer, visible.id, { ...base, title: "Public, edited", isPublic: "on" }, 0);
    assert.equal((await getPublicResolution(visible.id))?.resolution.title, "Public, edited");
  } finally {
    await purge("resolution_register", published, publicName).catch(() => undefined);
    await purge("resolution_register", internal, internalName).catch(() => undefined);
    await db.delete(s.users).where(inArray(s.users.id, [admin.id, writer.id, reader.id]));
  }
});
