// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 3: withdrawn applications, account restrictions of budget positions,
// hidden account defaults, public field masking and database-level locks.
// Only against an isolated, migrated test database.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { generateToken } from "../lib/token";
import { lockApplicationCard, LockGateError } from "../lib/card-lock";
import { BudgetValidationError, writeBudgetPositions } from "../lib/card-budget-db";
import { writeBudgetPlan } from "../lib/card-budget-plan-db";
import { getApplicationStatusByToken } from "../lib/public-status";
import { cashbookCardAllowed } from "../lib/cashbook/eligibility";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());
const isolated = () => assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);

test("ORL-SEC-004: a withdrawn application is never locked, also not in SQL", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-withdrawn-${suffix}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R3 withdrawn ${suffix}`, ownerId: owner.id, isApplicationBoard: true }).returning();
  try {
    const [lockColumn] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Angenommen", position: 0, isLockColumn: true }).returning();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: lockColumn.id, title: "Synthetic", applicant: "Synthetic", token: generateToken(), withdrawnAt: new Date() }).returning();
    await assert.rejects(lockApplicationCard(owner, card.id, lockColumn.id), LockGateError);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, card.id)))[0].lockedAt, null);
    await assert.rejects(pool.query("update cards set locked_at = now() where id = $1", [card.id]), /cards_locked_not_withdrawn/);
    // A withdrawn card is not offered for cashbook payments either.
    const [book] = await db.insert(s.cashbooks).values({ name: `R3 book ${suffix}`, year: 2026, ownerId: owner.id, config: { ...defaultCashbookConfig, sourceBoardIds: [board.id] } }).returning();
    try {
      assert.equal(await cashbookCardAllowed(owner, book, { ...card, lockedAt: new Date() }, board), false);
    } finally { await purgeTestResource("cashbook", book.id); }
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-SEC-005: budget positions follow the board's account selection; stored accounts stay valid", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-positions-${suffix}` }).returning();
  const [allowed, other, legacy] = await db.insert(s.accounts).values(["allowed", "other", "legacy"].map((name) => ({ name: `R3 ${name} ${suffix}` }))).returning();
  const [board] = await db.insert(s.boards).values({ name: `R3 positions ${suffix}`, ownerId: owner.id, legacyFinanceFields: true }).returning();
  try {
    await db.insert(s.boardCardFields).values(["budget_title", "account", "requested_amount"].map((fieldKey) => ({ boardId: board.id, fieldKey, visible: true })));
    await db.insert(s.boardAccounts).values({ boardId: board.id, accountId: allowed.id });
    const visible = new Set(["budget_title", "account", "requested_amount"]);
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open", position: 0 }).returning();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Budget", applicant: "", token: generateToken(), accountId: legacy.id }).returning();
    const write = (accountId: number, description: string | null = null) => db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(s.cards).where(eq(s.cards.id, card.id)).for("update");
      return writeBudgetPositions(tx, fresh, [{ id: randomUUID(), budgetTitle: "1200", description, accountId, requestedAmount: 100 }], fresh.budgetRevision, visible);
    });
    // Single-mode shortcut (description null) must not put an unpermitted account on the card.
    await assert.rejects(write(other.id), (error) => error instanceof BudgetValidationError && /freigegeben/.test(error.message));
    await assert.rejects(write(other.id, "Position"), BudgetValidationError);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, card.id)))[0].accountId, legacy.id);
    await write(legacy.id); // the card's current account remains permitted
    await write(allowed.id, "Position");
    const positions = await db.select().from(s.cardBudgetPositions).where(eq(s.cardBudgetPositions.cardId, card.id));
    assert.deepEqual(positions.map((row) => row.accountId), [allowed.id]);
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from accounts where id = any($1)", [[allowed.id, other.id, legacy.id]]);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-SEC-009: a hidden card account is never used as the planning default", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-plan-${suffix}` }).returning();
  const [account] = await db.insert(s.accounts).values({ name: `R3 hidden ${suffix}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R3 plan ${suffix}`, ownerId: owner.id, isApplicationBoard: true, legacyFinanceFields: true }).returning();
  try {
    await db.insert(s.boardCardFields).values({ boardId: board.id, fieldKey: "account", visible: false });
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open", position: 0 }).returning();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Plan", applicant: "", token: generateToken(), accountId: account.id }).returning();
    const plan = () => writeBudgetPlan(owner, card.id, 0, [{ amount: "1,00", budgetTitle: "1200" }]);
    await assert.rejects(plan(), /vorhandenes Konto/);
    const [activity] = await db.select().from(s.cardActivity).where(eq(s.cardActivity.cardId, card.id));
    assert.equal(activity, undefined, "nothing written, the hidden account name never reaches the history");
    // With the field visible the card account is the default again (fails later on the empty catalog).
    await db.update(s.boardCardFields).set({ visible: true }).where(eq(s.boardCardFields.boardId, board.id));
    await assert.rejects(plan(), (error: Error) => !/vorhandenes Konto/.test(error.message));
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from accounts where id=$1", [account.id]);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-SEC-008/030: public status hides number and applicant note of hidden fields", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-status-${suffix}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R3 status ${suffix}`, ownerId: owner.id }).returning();
  try {
    const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    await db.insert(s.boardCardFields).values(["number", "applicant_note"].map((fieldKey) => ({ boardId: board.id, fieldKey, visible: true })));
    const token = generateToken();
    await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, publicStatusId: status.id, title: "Synthetic", applicant: "Synthetic", token, number: "A-7", applicantNote: "Bitte Quittung nachreichen" });
    const shown = (await getApplicationStatusByToken(token))!;
    assert.equal(shown.number, "A-7");
    assert.equal(shown.applicantNote, "Bitte Quittung nachreichen");
    await db.update(s.boardCardFields).set({ visible: false }).where(eq(s.boardCardFields.boardId, board.id));
    const hidden = (await getApplicationStatusByToken(token))!;
    assert.equal(hidden.number, null);
    assert.equal(hidden.applicantNote, null);
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-SEC-012: finance plan changes wait for a finance overview that is being closed", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-finance-${suffix}` }).returning();
  const [finance] = await db.insert(s.financeBoards).values({ name: `R3 finance ${suffix}`, ownerId: owner.id }).returning();
  const closer = await pool.connect(), writer = await pool.connect();
  try {
    await closer.query("begin");
    await closer.query("select id from finance_boards where id = $1 for update", [finance.id]);
    await writer.query("begin");
    await writer.query("set local lock_timeout = '300ms'");
    // The closing transaction holds the row: the plan change blocks instead of slipping in.
    await assert.rejects(writer.query("insert into finance_plan_items (finance_board_id, haushaltstitel, title, kind) values ($1, '1200', 'Synthetic', 'expense')", [finance.id]), /lock timeout/);
    await writer.query("rollback");
    await closer.query("rollback");
    await writer.query("insert into finance_plan_items (finance_board_id, haushaltstitel, title, kind) values ($1, '1200', 'Synthetic', 'expense')", [finance.id]);
  } finally {
    closer.release();
    writer.release();
    await purgeTestResource("finance", finance.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-SEC-013: working files cannot be added to a cashbook in the recycle bin", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r3-working-${suffix}` }).returning();
  const [book] = await db.insert(s.cashbooks).values({ name: `R3 working ${suffix}`, year: 2026, ownerId: owner.id, config: defaultCashbookConfig }).returning();
  try {
    const [entry] = await db.insert(s.cashbookEntries).values({ cashbookId: book.id, creatorId: owner.id, state: "draft", data: {} as never, role: "speaker", files: [] }).returning();
    const link = () => pool.query("insert into cashbook_working_files (entry_id, filename, url) values ($1, 'Rechnung', 'https://cloud.example/f/1')", [entry.id]);
    await link();
    await pool.query("update cashbooks set deleted_at = now() where id = $1", [book.id]).catch(() => undefined);
    const [trashed] = await db.select({ deletedAt: s.cashbooks.deletedAt }).from(s.cashbooks).where(eq(s.cashbooks.id, book.id));
    if (trashed.deletedAt) await assert.rejects(link(), /Papierkorb/);
    else {
      // The root guard only lets moveToTrash set deleted_at; use the real lifecycle.
      const { moveToTrash } = await import("../lib/trash");
      const [admin] = await db.insert(s.users).values({ username: `r3-admin-${suffix}`, role: "admin" }).returning();
      try { await moveToTrash(admin, "cashbook", book.id, "LÖSCHEN", { cashbookName: book.name }); } finally { await pool.query("delete from users where id=$1", [admin.id]); }
      await assert.rejects(link(), /Papierkorb/);
    }
  } finally {
    await purgeTestResource("cashbook", book.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});
