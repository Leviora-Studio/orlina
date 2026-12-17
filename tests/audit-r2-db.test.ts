// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 2: public status projection, board account restrictions and
// MCP client registration capacity. Only against an isolated, migrated test database.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, like, sql } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { generateToken } from "../lib/token";
import { getApplicationStatusByToken } from "../lib/public-status";
import { updateCardViaApi } from "../lib/api-cards";
import { boardAllowedAccountIds } from "../lib/fiscal-years";
import { insertMcpClient, MCP_MAX_CLIENTS } from "../lib/mcp-oauth";
import { purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());

const ISOLATED = /^\/orlina_workflows_test_/;

async function legacyBoard(ownerId: number, name: string, fields: string[]) {
  const [board] = await db.insert(s.boards).values({ name, ownerId, legacyFinanceFields: true }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
  if (fields.length) await db.insert(s.boardCardFields).values(fields.map((fieldKey) => ({ boardId: board.id, fieldKey, visible: true })));
  return { board, status };
}

test("ORL-R2-003/015: public status hides generated instructions and approved amounts of hidden fields", { timeout: 60_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r2-status-${suffix}` }).returning();
  const { board, status } = await legacyBoard(owner.id, `R2 status ${suffix}`, ["approved_amount", "other_pdfs"]);
  try {
    const token = generateToken();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Synthetic", applicant: "Synthetic", token, approvedAmount: 12_345 }).returning();
    await db.insert(s.attachments).values([
      { cardId: card.id, kind: "other", filename: "nachreichung.pdf", path: `cards/${card.id}/n.pdf`, mime: "application/pdf", size: 10 },
      { cardId: card.id, kind: "other", uploadPurpose: "instruction", filename: "1_Anweisung1.pdf", path: `cards/${card.id}/a.pdf`, mime: "application/pdf", size: 10 },
    ]);
    const visible = (await getApplicationStatusByToken(token))!;
    assert.deepEqual(visible.documents.map((document) => document.filename), ["nachreichung.pdf"]);
    assert.equal(visible.approvedAmountCents, 12_345);
    await db.update(s.boardCardFields).set({ visible: false }).where(eq(s.boardCardFields.boardId, board.id));
    const hidden = (await getApplicationStatusByToken(token))!;
    assert.equal(hidden.approvedAmountCents, null, "hidden approved_amount field is not public");
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-R2-041: card account writes follow the board's account selection; the current account stays valid", { timeout: 60_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r2-accounts-${suffix}` }).returning();
  const [allowed, other, legacy] = await db.insert(s.accounts).values(["allowed", "other", "legacy"].map((name) => ({ name: `R2 ${name} ${suffix}` }))).returning();
  const { board, status } = await legacyBoard(owner.id, `R2 accounts ${suffix}`, ["account"]);
  try {
    assert.equal(await boardAllowedAccountIds(board), null, "no selection and no fiscal year: unrestricted");
    await db.insert(s.boardAccounts).values({ boardId: board.id, accountId: allowed.id });
    assert.deepEqual(await boardAllowedAccountIds(board), [allowed.id]);
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Synthetic", applicant: "Synthetic", token: generateToken(), accountId: legacy.id }).returning();
    const rejected = await updateCardViaApi(owner, board, card, { accountId: other.id });
    assert.equal(rejected.ok, false);
    assert.equal(!rejected.ok && rejected.status, 400);
    const kept = await updateCardViaApi(owner, board, card, { accountId: legacy.id, title: "Still legacy" });
    assert.equal(kept.ok, true, "the card's current account remains permitted");
    const switched = await updateCardViaApi(owner, board, card, { accountId: allowed.id });
    assert.equal(switched.ok && switched.value.accountId, allowed.id);
    const [fresh] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    const back = await updateCardViaApi(owner, board, fresh, { accountId: legacy.id });
    assert.equal(back.ok, false, "a former account is not permitted again once replaced");
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from accounts where id = any($1)", [[allowed.id, other.id, legacy.id]]);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("ORL-R2-006: a full client registry evicts only old unapproved registrations, all or nothing", { timeout: 120_000 }, async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, ISOLATED);
  const prefix = `r2test-${randomUUID().slice(0, 8)}-`;
  const count = async () => (await db.select({ value: sql<number>`count(*)::int` }).from(s.mcpClients))[0].value;
  try {
    const missing = MCP_MAX_CLIENTS - await count();
    assert.ok(missing > 0, "test database has room for synthetic clients");
    await pool.query(
      `insert into mcp_clients (id, name, redirect_uris, created_at)
       select $1 || g, 'Synthetic', '["https://client.example/cb"]'::jsonb, now() from generate_series(1, $2) g`,
      [prefix, missing],
    );
    assert.equal(await count(), MCP_MAX_CLIENTS);
    // Only fresh registrations: nothing may be evicted and nothing inserted.
    const ownBefore = (await db.select({ id: s.mcpClients.id }).from(s.mcpClients).where(like(s.mcpClients.id, `${prefix}%`))).length;
    assert.equal(await insertMcpClient({ id: `${prefix}fresh`, name: "New", redirectUris: ["https://client.example/cb"] }), false);
    assert.equal((await db.select({ id: s.mcpClients.id }).from(s.mcpClients).where(like(s.mcpClients.id, `${prefix}%`))).length, ownBefore);
    // Once they are old and unapproved, exactly enough are evicted to make room.
    await pool.query("update mcp_clients set created_at = now() - interval '1 hour' where id like $1", [`${prefix}%`]);
    assert.equal(await insertMcpClient({ id: `${prefix}new`, name: "New", redirectUris: ["https://client.example/cb"] }), true);
    assert.equal(await count(), MCP_MAX_CLIENTS);
    assert.equal((await db.select({ id: s.mcpClients.id }).from(s.mcpClients).where(eq(s.mcpClients.id, `${prefix}new`))).length, 1);
  } finally {
    await pool.query("delete from mcp_clients where id like $1", [`${prefix}%`]);
  }
});
