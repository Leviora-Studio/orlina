// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Regression tests for security audit round 1 (ORL-014, ORL-038 part 4, ORL-044).
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import * as service from "../lib/meetings/service";
import { linkCardMeeting, cardMeetingInfo } from "../lib/meetings/card-links";
import { saveFinanceConfiguration, markFinanceTopic, planFinanceCard } from "../lib/meetings/finance";
import { purgeTestResource, purgeTestMeetings } from "./helpers/trash-cleanup";

after(() => pool.end());

const raw = { title: "Topic", description: "", motion: "", presenter: "", kind: "discussion", durationMinutes: 5, confidential: false, state: "scheduled", outcome: "" };

test("meeting finance links, configuration and personal transfers respect meeting access and confidentiality", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [owner, writer, reader] = await db.insert(s.users).values(["owner", "writer", "reader"].map(role => ({ username: `audit-f-${role}-${suffix}` }))).returning();
  const [board] = await db.insert(s.boards).values({ name: `Audit F applications ${suffix}`, isApplicationBoard: true, ownerId: owner.id }).returning();
  const [open] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open" }).returning();
  await db.insert(s.boardAccess).values({ boardId: board.id, userId: writer.id, accessLevel: "write" });
  await db.insert(s.boardCardFields).values(["meeting", "number"].map(fieldKey => ({ boardId: board.id, fieldKey, visible: true })));
  const [card, card2] = await db.insert(s.cards).values([1, 2].map(i => ({ boardId: board.id, statusId: open.id, title: `Audit application ${i}`, applicant: "Synthetic applicant", token: randomUUID() }))).returning();
  const areas = await db.insert(s.meetingAreas).values([
    { name: "Audit visible", ownerId: owner.id },
    { name: "Audit private", ownerId: owner.id },
    { name: "Audit finance", ownerId: owner.id, financeBoardId: board.id, financeTargetStatusId: open.id },
    { name: "Audit writer-owned", ownerId: writer.id },
  ]).returning();
  const [areaA, areaB, areaC, areaW] = areas;
  const [mA, mB, mC] = await db.insert(s.meetings).values([areaA, areaB, areaC].map(area => ({ areaId: area.id, ownerId: owner.id, title: `${area.name} meeting`, startsAt: new Date("2026-12-20T12:00Z") }))).returning();
  const personalIds: number[] = [];
  try {
    await db.insert(s.meetingAreaAccess).values([{ areaId: areaA.id, userId: writer.id, accessLevel: "read" }, { areaId: areaA.id, userId: reader.id, accessLevel: "read" }]);
    const rev = async () => (await cardMeetingInfo(owner, card.id)).revision;
    const financeTopic = async (meetingId: number) => (await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId, meetingId), eq(s.meetingTopics.financeCardId, card.id))))[0];

    // ORL-014: unlinking/relinking must not withdraw TOPs of a meeting the board writer cannot see.
    await linkCardMeeting(owner, card.id, mB.id, -1);
    const topicB = await financeTopic(mB.id);
    assert.equal(topicB.state, "scheduled");
    await assert.rejects(linkCardMeeting(writer, card.id, mA.id, await rev()), /bisher verknüpfte Sitzung/);
    await assert.rejects(linkCardMeeting(writer, card.id, null, await rev()), /bisher verknüpfte Sitzung/);
    assert.equal((await financeTopic(mB.id)).state, "scheduled");
    // A confidential finance TOP (own or inherited) stays untouched and unrevealed for a
    // non-manager with read access: relinking succeeds without withdrawing it (round 3, ORL-SEC-023).
    await db.insert(s.meetingAreaAccess).values({ areaId: areaB.id, userId: writer.id, accessLevel: "read" });
    await db.update(s.meetingTopics).set({ confidential: true }).where(eq(s.meetingTopics.id, topicB.parentId!));
    await linkCardMeeting(writer, card.id, mA.id, await rev());
    assert.equal((await financeTopic(mB.id)).state, "scheduled");
    assert.equal((await financeTopic(mA.id)).state, "scheduled");
    await linkCardMeeting(owner, card.id, mB.id, await rev());
    assert.equal((await financeTopic(mA.id)).state, "withdrawn");
    await db.update(s.meetingTopics).set({ confidential: false }).where(eq(s.meetingTopics.id, topicB.parentId!));
    await linkCardMeeting(writer, card.id, mA.id, await rev());
    assert.equal((await financeTopic(mB.id)).state, "withdrawn");
    assert.equal((await financeTopic(mA.id)).state, "scheduled");
    // An individually confidential withdrawn sub-TOP is neither rescheduled nor revealed by a non-manager.
    await db.update(s.meetingTopics).set({ confidential: true }).where(eq(s.meetingTopics.id, topicB.id));
    await assert.rejects(linkCardMeeting(writer, card.id, mB.id, await rev()), /nicht zugänglich/);
    assert.equal((await financeTopic(mB.id)).state, "withdrawn");
    assert.equal((await financeTopic(mA.id)).state, "scheduled");
    await linkCardMeeting(owner, card.id, mB.id, await rev());
    assert.equal((await financeTopic(mB.id)).state, "scheduled");

    // ORL-014: planned finance sub-TOPs inherit the parent's confidentiality and section.
    const meetingRevision = async (id: number) => (await db.select().from(s.meetings).where(eq(s.meetings.id, id)))[0].revision;
    const root = await service.createTopic(owner, mC.id, { ...raw, title: "Finanzanträge" });
    await markFinanceTopic(owner, root, true, await meetingRevision(mC.id));
    await db.update(s.meetingTopics).set({ confidential: true, section: "non_public" }).where(eq(s.meetingTopics.id, root));
    const child = await planFinanceCard(owner, root, card2.id, await meetingRevision(mC.id));
    const [planned] = await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, child));
    assert.equal(planned.confidential, true);
    assert.equal(planned.section, "non_public");

    // ORL-038 (part 4): without board management the field configuration is never consulted.
    for (const template of ["{{notes}}", "{{title}}", "{{unknown"]) {
      await assert.rejects(saveFinanceConfiguration(writer, areaW.id, board.id, [], open.id, template), /Verwaltungsrechte auf dem Antragsboard/);
    }
    for (const boardId of [2147483647, 2 ** 40]) {
      await assert.rejects(saveFinanceConfiguration(writer, areaW.id, boardId, [], open.id, "{{notes}}"), /Verwaltungsrechte auf dem Antragsboard/);
    }

    // ORL-044: personal topics and reader transfers stay in the public section.
    const personal = await service.createTopic(reader, null, { ...raw, state: "proposed", section: "non_public" });
    personalIds.push(personal);
    await service.saveTopic(reader, personal, { ...raw, state: "proposed", section: "non_public" }, 0, false);
    assert.equal((await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, personal)))[0].section, "public");
    await db.update(s.meetingTopics).set({ section: "opening" }).where(eq(s.meetingTopics.id, personal));
    const copy = await service.transferTopic(reader, personal, mA.id, true);
    const [proposal] = await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, copy));
    assert.equal(proposal.section, "public");
    assert.equal(proposal.state, "proposed");
  } finally {
    for (const id of personalIds) await purgeTestResource("topic", id);
    for (const area of areas) await purgeTestMeetings(area.id);
    await db.delete(s.meetingAreas).where(inArray(s.meetingAreas.id, areas.map(area => area.id)));
    await db.delete(s.cards).where(inArray(s.cards.id, [card.id, card2.id]));
    await db.delete(s.boards).where(eq(s.boards.id, board.id));
    await db.delete(s.users).where(inArray(s.users.id, [owner.id, writer.id, reader.id]));
  }
});
