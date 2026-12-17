// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 5: live re-checks inside write transactions, public status field
// visibility, cashbook entry moves, outbox retention, draft ID purge and routing restore.
// Only against an isolated, migrated test database.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, access } from "node:fs/promises";
import { dirname } from "node:path";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { generateToken } from "../lib/token";
import { generateApiToken, authenticateApiToken } from "../lib/api-token";
import { revalidateApiWrite } from "../lib/api";
import { isLiveAdmin, lockLiveBoardWriter } from "../lib/authz";
import { getApplicationStatusByToken } from "../lib/public-status";
import { lockEntryInBook } from "../lib/cashbook/access";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { pruneEmailOutbox, retryFailedEmails, FAILED_EMAIL_RETENTION_DAYS } from "../lib/email";
import { moveToTrash, purgeTrashEntry, restoreTrashEntry } from "../lib/trash";
import { absPath } from "../lib/attachments";
import { purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());
const isolated = () => assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);

test("AUD-003/016/023: write transactions re-read token, person, role and board", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r5-owner-${suffix}`, role: "admin" }).returning();
  const [writer] = await db.insert(s.users).values({ username: `r5-writer-${suffix}`, role: "user" }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R5 live ${suffix}`, ownerId: owner.id }).returning();
  const [other] = await db.insert(s.boards).values({ name: `R5 other ${suffix}`, ownerId: owner.id }).returning();
  try {
    await db.insert(s.boardAccess).values({ boardId: board.id, userId: writer.id, accessLevel: "write" });
    // Token revoked while a slow body was being read: the write is rejected.
    const token = generateApiToken();
    await db.insert(s.apiTokens).values({ userId: writer.id, name: "r5", tokenHash: token.hash, prefix: token.prefix, scope: "write" });
    const ctx = await authenticateApiToken(`Bearer ${token.token}`);
    assert.ok(ctx);
    assert.ok(!("status" in (await revalidateApiWrite(ctx, board.id, "x"))));
    await db.delete(s.apiTokens).where(eq(s.apiTokens.tokenHash, token.hash));
    const revoked = await revalidateApiWrite(ctx, board.id, "x");
    assert.equal("status" in revoked && revoked.status, 401);

    // Live board writer: board identity, write grant and activation are read under the lock.
    assert.ok(await db.transaction((tx) => lockLiveBoardWriter(tx, writer.id, board.id)));
    assert.equal(await db.transaction((tx) => lockLiveBoardWriter(tx, writer.id, board.id, other.id)), null);
    await db.update(s.boardAccess).set({ accessLevel: "read" }).where(eq(s.boardAccess.boardId, board.id));
    assert.equal(await db.transaction((tx) => lockLiveBoardWriter(tx, writer.id, board.id)), null);
    await db.update(s.boardAccess).set({ accessLevel: "write" }).where(eq(s.boardAccess.boardId, board.id));
    await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, writer.id));
    assert.equal(await db.transaction((tx) => lockLiveBoardWriter(tx, writer.id, board.id)), null);

    // Demoted admins lose admin-only writes that were already in flight.
    assert.equal(await db.transaction((tx) => isLiveAdmin(tx, owner.id)), true);
    await db.update(s.users).set({ role: "user" }).where(eq(s.users.id, owner.id));
    assert.equal(await db.transaction((tx) => isLiveAdmin(tx, owner.id)), false);
  } finally {
    await purgeTestResource("board", board.id);
    await purgeTestResource("board", other.id);
    await pool.query("delete from users where id = any($1)", [[owner.id, writer.id]]);
  }
});

test("AUD-009/010: the status link only lists visible files and never a rejected approved amount", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r5-status-${suffix}`, role: "admin" }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R5 status ${suffix}`, ownerId: owner.id, legacyFinanceFields: true }).returning();
  try {
    const [open] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    const [rejected] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Abgelehnt", position: 1 }).returning();
    await db.update(s.boards).set({ rejectedStatusId: rejected.id }).where(eq(s.boards.id, board.id));
    // annex_a and other_pdfs are hidden (no row = hidden); finance_request and approved_amount are visible.
    await db.insert(s.boardCardFields).values([{ boardId: board.id, fieldKey: "finance_request" }, { boardId: board.id, fieldKey: "approved_amount" }]);
    const token = generateToken();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: open.id, title: "Synthetic", applicant: "Synthetic", token, approvedAmount: 12_300 }).returning();
    for (const kind of ["finance_request", "annex_a", "other"] as const) {
      await db.insert(s.attachments).values({ cardId: card.id, kind, filename: `${kind}.pdf`, path: `cards/${card.id}/${kind}.pdf`, mime: "application/pdf", size: 10 });
    }
    const status = await getApplicationStatusByToken(token);
    assert.ok(status);
    assert.deepEqual(status.documents.map((doc) => doc.kind).sort(), ["finance_request"]);
    assert.equal(status.canUploadDocuments, false);
    assert.equal(status.approvedAmountCents, 12_300);
    await db.update(s.cards).set({ statusId: rejected.id }).where(eq(s.cards.id, card.id));
    assert.equal((await getApplicationStatusByToken(token))?.approvedAmountCents, null);
  } finally {
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("AUD-017: a cashbook entry moved to another book cannot be changed through the old book", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r5-cash-${suffix}`, role: "admin" }).returning();
  const [book] = await db.insert(s.cashbooks).values({ name: `R5 A ${suffix}`, ownerId: owner.id, config: defaultCashbookConfig, year: 2026 }).returning();
  const [later] = await db.insert(s.cashbooks).values({ name: `R5 B ${suffix}`, ownerId: owner.id, config: defaultCashbookConfig, year: 2027 }).returning();
  try {
    const [entry] = await db.insert(s.cashbookEntries).values({ cashbookId: book.id, creatorId: owner.id, role: "speaker", data: { kind: "business" } as never }).returning();
    assert.equal((await db.transaction((tx) => lockEntryInBook(tx, entry.id, book.id))).id, entry.id);
    await db.update(s.cashbookEntries).set({ cashbookId: later.id }).where(eq(s.cashbookEntries.id, entry.id));
    await assert.rejects(db.transaction((tx) => lockEntryInBook(tx, entry.id, book.id)), /zwischenzeitlich geändert/);
  } finally {
    await purgeTestResource("cashbook", book.id);
    await purgeTestResource("cashbook", later.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("AUD-018/019: outbox links expire, retries need a live card, and purges remove outbox rows and draft ID copies", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [owner] = await db.insert(s.users).values({ username: `r5-mail-${suffix}`, role: "admin" }).returning();
  const [board] = await db.insert(s.boards).values({ name: `R5 mail ${suffix}`, ownerId: owner.id }).returning();
  const outboxIds: number[] = [];
  try {
    const [open] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Eingang", position: 0 }).returning();
    const token = generateToken();
    const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: open.id, title: "Synthetic", applicant: "Synthetic", token }).returning();
    const old = new Date(Date.now() - (FAILED_EMAIL_RETENTION_DAYS + 1) * 86_400_000);
    const insert = async (statusLink: string, createdAt = new Date()) => {
      const [row] = await db.insert(s.emailOutbox).values({ kind: "application", recipient: "applicant@example.test", payload: { title: "Synthetic", statusLink }, state: "failed", attempts: 5, createdAt }).returning();
      outboxIds.push(row.id);
      return row.id;
    };
    const expired = await insert(token, old), live = await insert(token), orphan = await insert(generateToken());
    await retryFailedEmails();
    const state = async (id: number) => (await db.select({ state: s.emailOutbox.state }).from(s.emailOutbox).where(eq(s.emailOutbox.id, id)))[0]?.state;
    assert.equal(await state(live), "pending");
    assert.equal(await state(orphan), "failed");
    assert.equal(await state(expired), "failed");
    await pruneEmailOutbox();
    assert.equal(await state(expired), undefined);
    assert.equal(await state(orphan), "failed");

    // Draft copy of the student ID card attached to the card.
    const draftPath = `drafts/${randomUUID()}/Studierendenausweis.pdf`;
    await mkdir(dirname(absPath(draftPath)), { recursive: true });
    await writeFile(absPath(draftPath), "%PDF-1.4\n%%EOF\n");
    await db.insert(s.applicationDrafts).values({ tokenHash: randomUUID(), mode: "amendment", sourceCardId: card.id, studentCardPath: draftPath, clientHash: "x", expiresAt: new Date(Date.now() + 86_400_000) });
    const entryId = await moveToTrash(owner, "card", card.id, "LÖSCHEN");
    await purgeTrashEntry(owner, entryId, "ENDGÜLTIG");
    assert.equal(await state(live), undefined, "outbox row of the purged card is removed");
    await assert.rejects(access(absPath(draftPath)), /ENOENT/);
    assert.equal((await pool.query("select 1 from application_drafts where student_card_path=$1", [draftPath])).rowCount, 0);
  } finally {
    await pool.query("delete from email_outbox where id = any($1)", [outboxIds]);
    await purgeTestResource("board", board.id);
    await pool.query("delete from users where id=$1", [owner.id]);
  }
});

test("AUD-036: restored locations come back disabled", { timeout: 60_000 }, async () => {
  isolated();
  const suffix = randomUUID().slice(0, 8);
  const [admin] = await db.insert(s.users).values({ username: `r5-loc-${suffix}`, role: "admin" }).returning();
  const [location] = await db.insert(s.locations).values({ name: `R5 Standort ${suffix}`, enabled: true }).returning();
  try {
    const entryId = await moveToTrash(admin, "location", location.id, "LÖSCHEN");
    await restoreTrashEntry(admin, entryId, "WIEDERHERSTELLEN");
    const [restored] = await db.select().from(s.locations).where(eq(s.locations.id, location.id));
    assert.equal(restored.deletedAt, null);
    assert.equal(restored.enabled, false);
  } finally {
    await pool.query("delete from locations where id=$1", [location.id]);
    await pool.query("delete from users where id=$1", [admin.id]);
  }
});
