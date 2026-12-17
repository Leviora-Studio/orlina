// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 4: board identity of API mutations, routing/permission re-checks under
// locks, loan state machine, closed meetings, MCP cleanup, grants and concurrent creation.
// Only against an isolated, migrated test database.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { generateToken } from "../lib/token";
import { lockApplicationCard, LockGateError } from "../lib/card-lock";
import { writeBudgetPlan } from "../lib/card-budget-plan-db";
import { BudgetPlanError } from "../lib/card-budget-plan";
import { moveToTrash } from "../lib/trash";
import { TrashError } from "../lib/trash-error";
import { submitPublicFeedback } from "../lib/public-feedback-submission";
import { AttachmentFieldHiddenError, storeApiAttachment } from "../lib/api-card-extras";
import { BoardCreationError, createLoanBoardForInventory } from "../lib/boards";
import { addLoanItem, withdrawLoan } from "../lib/inventory-loans";
import { assignCardNumberTx } from "../lib/numbering";
import { getApplicationStatusByToken } from "../lib/public-status";
import { pruneMcpCredentials } from "../lib/mcp-oauth";
import * as meetings from "../lib/meetings/service";
import { requireMeeting } from "../lib/meetings/access";
import { berlinInputDate } from "../lib/meetings/validation";
import { saveCashbookGrant } from "../lib/cashbook/service";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { purgeTestMeetings, purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());
const isolated = () => assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
const pdf = (name: string) => new File([`%PDF-1.4\n% synthetic ${name}\n%%EOF\n`], name, { type: "application/pdf" });

test("ORL-006/014: API mutations stay on the checked board; the lock column is checked before portal state", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r4-identity-${suffix}`, role: "admin" }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R4 identity ${suffix}`, ownerId: owner.id, isApplicationBoard: true }).returning();
  const [other] = await db.insert(s.boards).values({ name: `R4 other ${suffix}`, ownerId: owner.id, isApplicationBoard: true }).returning();
  try {
    const [open] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    const [lockColumn] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Angenommen", position: 1, isLockColumn: true }).returning();
    // A withdrawn card in a non-lock column: the withdrawal must not be revealed by a lock attempt.
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: open.id, title: "Synthetic", applicant: "Synthetic", token: generateToken(), withdrawnAt: new Date() }).returning();
    await assert.rejects(lockApplicationCard(owner, card.id, open.id), (error) => error instanceof LockGateError && /Spalte/.test(error.message));
    await assert.rejects(lockApplicationCard(owner, card.id, lockColumn.id), (error) => error instanceof LockGateError && /Spalte/.test(error.message));
    // A board-restricted token checked against another board cannot act on this card.
    await assert.rejects(lockApplicationCard(owner, card.id, open.id, { expectedBoardId: other.id }), /nicht verfügbar/);
    await assert.rejects(writeBudgetPlan(owner, card.id, 0, [], {}, { fromApi: true, expectedBoardId: other.id }), BudgetPlanError);
    await assert.rejects(moveToTrash(owner, "card", card.id, "LÖSCHEN", { expectedBoardId: other.id }), TrashError);
    const [stored] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    assert.equal(stored.deletedAt, null);
    assert.equal(stored.lockedAt, null);
  } finally {
    await purgeTestResource("board", board.id);
    await purgeTestResource("board", other.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-020: feedback routing is re-checked inside the creating transaction", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r4-feedback-${suffix}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R4 feedback ${suffix}`, ownerId: owner.id }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
  const [area] = await db.insert(s.feedbackAreas).values({ name: `R4 area ${suffix}`, enabled: true, targetBoardId: board.id, targetStatusId: status.id }).returning();
  try {
    const raw = { areaId: area.id, submitterName: "", feedback: "Synthetisches Feedback" };
    // The area is disabled after the pre-check (simulated in the same transaction): no card is created.
    const failed = await submitPublicFeedback(raw, {
      activityDetail: "Test",
      preflightTx: async (tx) => { await tx.update(s.feedbackAreas).set({ enabled: false }).where(eq(s.feedbackAreas.id, area.id)); return null; },
    });
    assert.equal(failed.ok, false);
    assert.equal(!failed.ok && "reason" in failed ? failed.reason : null, "area");
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.boardId, board.id))).length, 0);
    assert.equal((await db.select().from(s.feedbackAreas).where(eq(s.feedbackAreas.id, area.id)))[0].enabled, true, "rolled back");
    assert.equal((await submitPublicFeedback(raw, { activityDetail: "Test" })).ok, true);
  } finally {
    await pool.query("delete from feedback_areas where id=$1", [area.id]);
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-022: API uploads re-check field visibility and live write access under the card lock", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner, writer] = await db.insert(s.users).values([{ username: `r4-upload-owner-${suffix}` }, { username: `r4-upload-writer-${suffix}` }]).returning();
  const [board] = await db.insert(s.boards).values({ name: `R4 upload ${suffix}`, ownerId: owner.id }).returning();
  try {
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    await db.insert(s.boardCardFields).values({ boardId: board.id, fieldKey: "other_pdfs", visible: true });
    await db.insert(s.boardAccess).values({ boardId: board.id, userId: writer.id, accessLevel: "write" });
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Upload", applicant: "", token: generateToken() }).returning();
    await storeApiAttachment(card.id, writer.id, "other", pdf("ok.pdf"), undefined, "api", board.id);
    await db.update(s.boardCardFields).set({ visible: false }).where(and(eq(s.boardCardFields.boardId, board.id), eq(s.boardCardFields.fieldKey, "other_pdfs")));
    await assert.rejects(storeApiAttachment(card.id, writer.id, "other", pdf("hidden.pdf"), undefined, "api", board.id), AttachmentFieldHiddenError);
    await db.update(s.boardCardFields).set({ visible: true }).where(and(eq(s.boardCardFields.boardId, board.id), eq(s.boardCardFields.fieldKey, "other_pdfs")));
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, writer.id));
    await assert.rejects(storeApiAttachment(card.id, writer.id, "other", pdf("inactive.pdf"), undefined, "api", board.id));
    await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, writer.id));
    await db.update(s.boardAccess).set({ accessLevel: "read" }).where(eq(s.boardAccess.boardId, board.id));
    await assert.rejects(storeApiAttachment(card.id, writer.id, "other", pdf("read.pdf"), undefined, "api", board.id));
    const files = await db.select({ filename: s.attachments.filename }).from(s.attachments).where(eq(s.attachments.cardId, card.id));
    assert.deepEqual(files.map((file) => file.filename), ["ok.pdf"]);
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id = any($1)", [[owner.id, writer.id]]);
  }
});

test("ORL-010/031: loan withdrawals respect the card column, finalized loans stay unchanged, tracking boards are created once", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r4-loan-${suffix}` }).returning();
  const [inventory] = await db.insert(s.inventoryBoards).values({ name: `R4 loans ${suffix}`, ownerId: owner.id }).returning();
  try {
    await createLoanBoardForInventory(inventory, `R4 loans ${suffix} – Vorgänge`);
    // A second (e.g. concurrent) activation does not create an orphaned system board.
    await assert.rejects(createLoanBoardForInventory(inventory, "Zweites Board"), BoardCreationError);
    const [tracking] = await db.select().from(s.inventoryBoards).where(eq(s.inventoryBoards.id, inventory.id));
    assert.equal((await db.select().from(s.boards).where(eq(s.boards.inventoryBoardId, inventory.id))).length, 1);
    const [first] = await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, tracking.loanBoardId!)).orderBy(s.boardStatuses.position).limit(1);
    await db.insert(s.inventoryBoardFields).values({ boardId: inventory.id, fieldKey: "group", visible: true });
    const [lead, sibling] = await db.insert(s.inventoryItems).values([
      { boardId: inventory.id, name: "Bank A", groupName: "Bänke", quantity: 1, lendable: true },
      { boardId: inventory.id, name: "Bank B", groupName: "Bänke", quantity: 1, lendable: true },
    ]).returning();
    // Card already moved into "in Ausleihe": the borrower can no longer withdraw.
    const [card] = await db.insert(s.cards).values({ boardId: tracking.loanBoardId!, statusId: tracking.loanActiveStatusId!, title: "Bank", applicant: "Synthetic", token: generateToken() }).returning();
    const [loan] = await db.insert(s.inventoryLoans).values({ itemId: lead.id, status: "contract_signed", borrower: "Synthetic", requestedQuantity: 1, cardId: card.id }).returning();
    await db.insert(s.inventoryLoanItems).values({ loanId: loan.id, itemId: lead.id, quantity: 1 });
    assert.equal(await withdrawLoan(loan.id), false);
    assert.equal((await db.select().from(s.inventoryLoans).where(eq(s.inventoryLoans.id, loan.id)))[0].status, "contract_signed");
    await db.update(s.cards).set({ statusId: first.id }).where(eq(s.cards.id, card.id));
    assert.equal(await withdrawLoan(loan.id), true);
    // Finalized (withdrawn) loans do not accept further units; pending ones do.
    await addLoanItem(loan.id, sibling.id);
    assert.equal((await db.select().from(s.inventoryLoanItems).where(eq(s.inventoryLoanItems.loanId, loan.id))).length, 1);
    const [pending] = await db.insert(s.inventoryLoans).values({ itemId: lead.id, status: "requested", borrower: "Synthetic", requestedQuantity: 2 }).returning();
    await db.insert(s.inventoryLoanItems).values({ loanId: pending.id, itemId: lead.id, quantity: 1 });
    await addLoanItem(pending.id, sibling.id);
    assert.equal((await db.select().from(s.inventoryLoanItems).where(eq(s.inventoryLoanItems.loanId, pending.id))).length, 2);
    // Without a visible group field, group members cannot be added.
    await db.update(s.inventoryBoardFields).set({ visible: false }).where(eq(s.inventoryBoardFields.boardId, inventory.id));
    const [hidden] = await db.insert(s.inventoryLoans).values({ itemId: lead.id, status: "requested", borrower: "Synthetic", requestedQuantity: 2 }).returning();
    await db.insert(s.inventoryLoanItems).values({ loanId: hidden.id, itemId: lead.id, quantity: 1 });
    await addLoanItem(hidden.id, sibling.id);
    assert.equal((await db.select().from(s.inventoryLoanItems).where(eq(s.inventoryLoanItems.loanId, hidden.id))).length, 1);
  } finally {
    await purgeTestResource("inventory", inventory.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-031: card numbers are assigned only on the card's current board", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r4-number-${suffix}` }).returning();
  const [board, other] = await db.insert(s.boards).values([{ name: `R4 number ${suffix}`, ownerId: owner.id }, { name: `R4 number other ${suffix}`, ownerId: owner.id }]).returning();
  try {
    await db.insert(s.boardNumbering).values([{ boardId: board.id, enabled: true, prefix: "A" }, { boardId: other.id, enabled: true, prefix: "B" }]);
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Nummer", applicant: "", token: generateToken() }).returning();
    assert.equal(await db.transaction((tx) => assignCardNumberTx(tx, other.id, card.id)), null);
    assert.equal((await db.select().from(s.boardNumbering).where(eq(s.boardNumbering.boardId, other.id)))[0].next, 1, "no number consumed");
    const assigned = await db.transaction((tx) => assignCardNumberTx(tx, board.id, card.id));
    assert.ok(assigned?.startsWith("A"));
    assert.equal(await db.transaction((tx) => assignCardNumberTx(tx, board.id, card.id)), assigned, "idempotent");
  } finally {
    await purgeTestResource("board", board.id);
    await purgeTestResource("board", other.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-026: no general uploads in a final column of an application board", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r4-final-${suffix}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R4 final ${suffix}`, ownerId: owner.id, isApplicationBoard: true }).returning();
  try {
    const [open, done] = await db.insert(s.boardStatuses).values([{ boardId: board.id, name: "Eingang", position: 0 }, { boardId: board.id, name: "Zahlungen abgeschlossen", position: 1 }]).returning();
    await db.update(s.boards).set({ completedStatusId: done.id }).where(eq(s.boards.id, board.id));
    // Öffentliche allgemeine Uploads setzen das sichtbare Feld „Dateien (PDF)“ voraus.
    await db.insert(s.boardCardFields).values({ boardId: board.id, fieldKey: "other_pdfs" });
    const token = generateToken();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: open.id, publicStatusId: open.id, title: "Final", applicant: "Synthetic", token }).returning();
    assert.equal((await getApplicationStatusByToken(token))!.canUploadDocuments, true);
    await db.update(s.cards).set({ statusId: done.id, publicStatusId: done.id }).where(eq(s.cards.id, card.id));
    const shown = (await getApplicationStatusByToken(token))!;
    assert.equal(shown.canUploadDocuments, false);
    assert.equal(shown.canResubmit, false);
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-011/029: closed meetings keep their TOPs; grants only go to active accounts", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner, writer, inactive] = await db.insert(s.users).values([
    { username: `r4-meeting-owner-${suffix}` }, { username: `r4-meeting-writer-${suffix}` }, { username: `r4-meeting-inactive-${suffix}`, isActive: false },
  ]).returning();
  let areaId: number | undefined, writerAreaId: number | undefined;
  const values = { title: "Sitzung", committee: "Gremium", startsAt: berlinInputDate(new Date(Date.now() + 31 * 86400000)), submissionDeadline: berlinInputDate(new Date(Date.now() + 30 * 86400000)), location: "Raum", chair: "Leitung", state: "planning" };
  const [book] = await db.insert(s.cashbooks).values({ name: `R4 book ${suffix}`, year: 2026, ownerId: owner.id, config: defaultCashbookConfig }).returning();
  try {
    areaId = await meetings.saveArea(owner, null, `R4 Bereich ${suffix}`, "");
    await assert.rejects(meetings.saveAreaGrant(owner, areaId, "user", inactive.id, "write"), /nicht vorhanden/);
    await meetings.saveAreaGrant(owner, areaId, "user", writer.id, "write");
    const meetingId = await meetings.saveMeeting(owner, null, { ...values, areaId });
    const topicId = await meetings.createTopic(owner, meetingId, { title: "Haushalt", description: "", motion: "", presenter: "", kind: "decision", durationMinutes: 10, confidential: false, state: "scheduled", outcome: "" });
    await meetings.saveMeeting(owner, meetingId, { ...values, areaId, state: "closed" }, (await requireMeeting(owner, meetingId)).revision);
    writerAreaId = await meetings.saveArea(writer, null, `R4 eigener Bereich ${suffix}`, "");
    const targetId = await meetings.saveMeeting(writer, null, { ...values, areaId: writerAreaId });
    await assert.rejects(meetings.transferTopic(writer, topicId, targetId, false));
    const [source] = await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, topicId));
    assert.equal(source.transferred, false);
    assert.equal(source.hiddenAfterTransfer, false);
    await assert.rejects(saveCashbookGrant(owner, book.id, "user", inactive.id, "read"), /nicht verfügbar/);
  } finally {
    if (areaId) { await purgeTestMeetings(areaId); await purgeTestResource("meeting_area", areaId); }
    if (writerAreaId) { await purgeTestMeetings(writerAreaId); await purgeTestResource("meeting_area", writerAreaId); }
    await purgeTestResource("cashbook", book.id);
    await pool.query("delete from users where id = any($1)", [[owner.id, writer.id, inactive.id]]);
  }
});

test("ORL-019: revoked MCP grants are removed after a day and no longer pin their registration", { timeout: 60_000 }, async () => {
  isolated();
  const [user] = await db.insert(s.users).values({ username: `r4-mcp-${randomUUID()}` }).returning();
  const old = new Date(Date.now() - 3 * 86400_000);
  const clients = await db.insert(s.mcpClients).values([
    { id: randomUUID(), name: "revoked-old", redirectUris: ["https://c.example/cb"], createdAt: old },
    { id: randomUUID(), name: "revoked-recent", redirectUris: ["https://c.example/cb"], createdAt: old },
    { id: randomUUID(), name: "active", redirectUris: ["https://c.example/cb"], createdAt: old },
  ]).returning();
  try {
    await db.insert(s.mcpGrants).values([
      { id: randomUUID(), clientId: clients[0].id, userId: user.id, scope: "read", restricted: true, revokedAt: new Date(Date.now() - 2 * 86400_000) },
      { id: randomUUID(), clientId: clients[1].id, userId: user.id, scope: "read", restricted: true, revokedAt: new Date() },
      { id: randomUUID(), clientId: clients[2].id, userId: user.id, scope: "read", restricted: true },
    ]);
    await pruneMcpCredentials();
    const grants = await db.select({ clientId: s.mcpGrants.clientId }).from(s.mcpGrants).where(eq(s.mcpGrants.userId, user.id));
    assert.deepEqual(grants.map((g) => g.clientId).sort(), [clients[1].id, clients[2].id].sort());
    const left = await db.select({ id: s.mcpClients.id }).from(s.mcpClients);
    assert.ok(!left.some((c) => c.id === clients[0].id), "registration of the old revoked grant is pruned");
    assert.ok(left.some((c) => c.id === clients[1].id) && left.some((c) => c.id === clients[2].id));
  } finally {
    await pool.query("delete from mcp_clients where id = any($1)", [clients.map((c) => c.id)]);
    await pool.query("delete from users where id=$1", [user.id]);
  }
});
