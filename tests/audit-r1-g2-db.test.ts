// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { purgeTestResource } from "./helpers/trash-cleanup";
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { db, pool } from "../lib/db";
import { accounts, apiTokens, boardAccess, boardCardFields, boards, boardStatuses, cardAssignees, cards, users } from "../lib/db/schema";
import { authenticateApiToken, generateApiToken } from "../lib/api-token";
import { loadTaskOverviewData } from "../lib/task-overview-data";
import { BudgetValidationError, writeBudgetPositions } from "../lib/card-budget-db";
import { acquirePdfTextSlot, extractPdfText, PdfTextError } from "../lib/pdf-text";
import { GET as myCards } from "../app/api/v1/me/cards/route";

after(() => pool.end());
const isolated = () => assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);

test("API tokens are accepted only with the Bearer scheme (ORL-049)", async () => {
  isolated();
  const [user] = await db.insert(users).values({ username: `audit-g2-${randomUUID()}` }).returning();
  try {
    const generated = generateApiToken();
    await db.insert(apiTokens).values({ userId: user.id, name: "bearer", tokenHash: generated.hash, prefix: generated.prefix, scope: "read" });
    assert.equal(await authenticateApiToken(generated.token), null, "a raw token without scheme is rejected");
    assert.equal(await authenticateApiToken(`Basic ${generated.token}`), null);
    assert.equal(await authenticateApiToken(`Bearer ${generated.token} trailing`), null);
    assert.equal((await authenticateApiToken(`Bearer ${generated.token}`))?.user.id, user.id);
    assert.equal((await authenticateApiToken(`bearer  ${generated.token}`))?.user.id, user.id, "the scheme name is case-insensitive");
  } finally {
    await db.delete(apiTokens).where(eq(apiTokens.userId, user.id));
    await db.delete(users).where(eq(users.id, user.id));
  }
});

test("hidden assignee fields do not reveal assignments via /me/cards or the task overview (ORL-015)", async () => {
  isolated();
  const suffix = `audit-g2-${randomUUID()}`;
  const people = await db.insert(users).values(["owner", "member"].map((name) => ({ username: `${suffix}-${name}` }))).returning();
  const [owner, member] = people;
  const [board] = await db.insert(boards).values({ name: suffix, ownerId: owner.id }).returning();
  try {
    await db.insert(boardAccess).values({ boardId: board.id, userId: member.id });
    await db.insert(boardCardFields).values({ boardId: board.id, fieldKey: "assignee", visible: true });
    const [status] = await db.insert(boardStatuses).values({ boardId: board.id, name: "Open", position: 0 }).returning();
    const [card] = await db.insert(cards).values({ boardId: board.id, statusId: status.id, title: "Assigned", applicant: "", token: randomUUID().replace(/-/g, "") }).returning();
    await db.insert(cardAssignees).values({ cardId: card.id, userId: member.id });
    const generated = generateApiToken();
    await db.insert(apiTokens).values({ userId: member.id, name: suffix, tokenHash: generated.hash, prefix: generated.prefix, scope: "read" });
    const mine = async () => (await (await myCards(new Request("http://localhost:3000/api/v1/me/cards", { headers: { authorization: `Bearer ${generated.token}` } }))).json()).cards.map((c: { id: number }) => c.id);
    assert.deepEqual(await mine(), [card.id]);
    assert.deepEqual((await loadTaskOverviewData(member)).cards.map((c) => c.id), [card.id]);
    await db.update(boardCardFields).set({ visible: false }).where(eq(boardCardFields.boardId, board.id));
    assert.deepEqual(await mine(), [], "API must not reveal assignments on boards with a hidden assignee field");
    assert.deepEqual((await loadTaskOverviewData(member)).cards, [], "task overview must not reveal hidden assignments");
  } finally {
    await db.delete(apiTokens).where(inArray(apiTokens.userId, people.map((p) => p.id)));
    await purgeTestResource("board", board.id);
    await db.delete(users).where(inArray(users.id, people.map((p) => p.id)));
  }
});

test("budget positions reject any supplied hidden amount, matching or not (ORL-016)", async () => {
  isolated();
  const suffix = `audit-g2-${randomUUID()}`;
  const [owner] = await db.insert(users).values({ username: suffix }).returning();
  const [account] = await db.insert(accounts).values({ name: suffix }).returning();
  const [board] = await db.insert(boards).values({ name: suffix, ownerId: owner.id, legacyFinanceFields: true }).returning();
  try {
    await db.insert(boardCardFields).values([
      { boardId: board.id, fieldKey: "budget_title", visible: true },
      { boardId: board.id, fieldKey: "account", visible: true },
      { boardId: board.id, fieldKey: "requested_amount", visible: true },
      { boardId: board.id, fieldKey: "approved_amount", visible: false },
    ]);
    const visible = new Set(["budget_title", "account", "requested_amount"]);
    const [status] = await db.insert(boardStatuses).values({ boardId: board.id, name: "Open", position: 0 }).returning();
    const [card] = await db.insert(cards).values({ boardId: board.id, statusId: status.id, title: "Budget", applicant: "", token: randomUUID().replace(/-/g, ""), accountId: account.id, approvedAmount: 5000 }).returning();
    const row = { id: randomUUID(), budgetTitle: "1200", description: null, accountId: account.id };
    const attempt = (extra: Record<string, unknown>) => db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(cards).where(eq(cards.id, card.id)).for("update");
      return writeBudgetPositions(tx, fresh, [{ ...row, ...extra }], fresh.budgetRevision, visible);
    });
    const messages: string[] = [];
    for (const guess of [5000, 1, null]) {
      await assert.rejects(attempt({ approvedAmount: guess }), (error) => {
        assert.ok(error instanceof BudgetValidationError);
        messages.push(error.message);
        return true;
      });
    }
    assert.equal(new Set(messages).size, 1, "matching and non-matching guesses must be indistinguishable");
    const [unchanged] = await db.select().from(cards).where(eq(cards.id, card.id));
    assert.equal(unchanged.budgetRevision, 0);
    const saved = await attempt({ requestedAmount: 700 });
    assert.equal(saved.single, true);
    const [after] = await db.select().from(cards).where(eq(cards.id, card.id));
    assert.equal(after.approvedAmount, 5000, "the hidden amount is preserved");
    assert.equal(after.requestedAmount, 700);
  } finally {
    await purgeTestResource("board", board.id);
    await db.delete(accounts).where(eq(accounts.id, account.id));
    await db.delete(users).where(eq(users.id, owner.id));
  }
});

test("PDF text slots: one per user, two per process, reserved before reading (ORL-023)", async () => {
  const first = acquirePdfTextSlot(101);
  const busy = (fn: () => unknown) => assert.throws(fn, (error) => error instanceof PdfTextError && error.status === 429);
  try {
    busy(() => acquirePdfTextSlot(101));
    const second = acquirePdfTextSlot(102);
    try {
      busy(() => acquirePdfTextSlot(103));
      await assert.rejects(extractPdfText(new Uint8Array([1])), (error) => error instanceof PdfTextError && error.status === 429);
    } finally {
      second();
    }
    first();
    first(); // releasing twice must not free a foreign slot
    const again = acquirePdfTextSlot(101);
    const other = acquirePdfTextSlot(103);
    busy(() => acquirePdfTextSlot(104));
    again();
    other();
  } finally {
    first();
  }
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText("Slot transfer text", { x: 50, y: 700, size: 12, font });
  const kept = new Uint8Array(await doc.save());
  assert.match((await extractPdfText(kept, 1, 1)).text, /Slot transfer text/);
  assert.ok(kept.byteLength > 0, "without transfer the caller keeps its buffer");
  const release = acquirePdfTextSlot(105);
  const owned = new Uint8Array(kept);
  try {
    assert.match((await extractPdfText(owned, 1, 1, { slotHeld: true, transfer: true })).text, /Slot transfer text/);
  } finally {
    release();
  }
  assert.equal(owned.byteLength, 0, "an owned buffer is transferred to the worker instead of cloned");
});
