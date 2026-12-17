// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 1 (fork B): cashbook account binding, cashbook manage rights,
// budget-plan warning accounts, finance field masking and bounded report images.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { createCashbook, saveCashbookConfig, saveCashbookGrant, transitionCashbook } from "../lib/cashbook/service";
import { requireCashbook } from "../lib/cashbook/access";
import { accountApplicationCardIds, cashbookCardAllowed } from "../lib/cashbook/eligibility";
import { cashbookCandidates } from "../lib/cashbook/projection";
import { systemUserId } from "../lib/system-user";
import { budgetPlanWarnings } from "../lib/budget-plan-warnings";
import { loadFinanceData } from "../lib/finance-data";
import { berlinYear } from "../lib/finance-accounts";
import { reportImage } from "../lib/reports/applications";
import { ReportPdf } from "../lib/reports/pdf";

after(() => pool.end());

async function rejectsDb(promise: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(promise, (error: unknown) => { const e = error as { message?: string; cause?: { message?: string } }; return pattern.test(`${e.message} ${e.cause?.message ?? ""}`); });
}
const book = async (id: number) => (await db.select().from(s.cashbooks).where(eq(s.cashbooks.id, id)))[0];

test("cashbook account binding: admin-only, immutable for fiscal years, board rights for personal books, archived years excluded", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const year = 5000 + Math.floor(Math.random() * 4000);
  const [admin, demoted, bookkeeper] = await db.insert(s.users).values([
    { username: `ab-admin-${suffix}`, role: "admin" as const },
    { username: `ab-demoted-${suffix}`, role: "admin" as const },
    { username: `ab-keeper-${suffix}`, role: "user" as const },
  ]).returning();
  const [bound, free] = await db.insert(s.accounts).values([{ name: `Jahr ${suffix}` }, { name: `Frei ${suffix}` }]).returning();

  // ORL-002: a former admin who still owns an unposted legacy book cannot bind an account.
  const legacyId = await createCashbook(demoted, `Alt ${suffix}`, year);
  await db.update(s.users).set({ role: "user" }).where(eq(s.users.id, demoted.id));
  const former = { ...demoted, role: "user" as const };
  await assert.rejects(saveCashbookConfig(former, legacyId, 0, defaultCashbookConfig, undefined, year, free.id), /Nur Administrationskonten/);
  assert.equal((await book(legacyId)).accountId, null);
  await saveCashbookConfig(former, legacyId, 0, defaultCashbookConfig, undefined, year, null);
  await assert.rejects(saveCashbookConfig(admin, legacyId, 1, defaultCashbookConfig, undefined, year, free.id), /nötigen Rechte/, "non-owner admins do not manage person-owned books");

  // Fiscal-year book: account and year are immutable in the service and in SQL (migration 0139).
  const [fiscalYear] = await db.insert(s.fiscalYears).values({ year, createdBy: admin.id }).returning();
  await db.insert(s.fiscalYearAccounts).values({ fiscalYearId: fiscalYear.id, accountId: bound.id });
  const yearBookId = await createCashbook(admin, `Kasse ${suffix}`, year, bound.id);
  await assert.rejects(saveCashbookConfig(admin, yearBookId, 0, defaultCashbookConfig, undefined, year + 1, bound.id), /unveränderlich/);
  await assert.rejects(saveCashbookConfig(admin, yearBookId, 0, defaultCashbookConfig, undefined, year, null), /unveränderlich/);
  await rejectsDb(db.update(s.cashbooks).set({ accountId: null }).where(eq(s.cashbooks.id, yearBookId)), /unveränderlich/);
  await rejectsDb(db.update(s.cashbooks).set({ year: year + 1 }).where(eq(s.cashbooks.id, yearBookId)), /unveränderlich/);
  await saveCashbookConfig(admin, yearBookId, 0, { ...defaultCashbookConfig, purposeTemplate: "{{purpose}}" }, undefined, year, bound.id);

  // Locked application on a board of that fiscal year, planned on the bound account.
  const [board] = await db.insert(s.boards).values({ ownerId: admin.id, name: `Antragsboard ${suffix}`, isApplicationBoard: true, fiscalYearId: fiscalYear.id }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Offen", position: 0 }).returning();
  const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Antrag", applicant: "Synthetic", token: randomUUID(), number: "AB-1" }).returning();
  await db.insert(s.cardBudgetPlans).values({ cardId: card.id, allocations: [{ amount: 1000, budgetTitle: "1200", accountId: bound.id }] });
  await db.update(s.cards).set({ lockedAt: new Date(), lockedBy: admin.id }).where(eq(s.cards.id, card.id));
  const [locked] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
  assert.ok((await accountApplicationCardIds(bound.id, year)).has(card.id));
  assert.equal(await cashbookCardAllowed(bookkeeper, await book(yearBookId), locked, board), false, "person-owned book: board access required");
  assert.deepEqual(await cashbookCandidates(bookkeeper, await book(yearBookId)), []);
  await db.update(s.cashbooks).set({ ownerId: await systemUserId() }).where(eq(s.cashbooks.id, yearBookId));
  assert.equal(await cashbookCardAllowed(bookkeeper, await book(yearBookId), locked, board), true, "system-owned fiscal-year book bypasses board rights");
  // Archived fiscal years are read-only archive content and never bookable.
  await db.update(s.fiscalYears).set({ archivedAt: new Date(), archivedBy: admin.id }).where(eq(s.fiscalYears.id, fiscalYear.id));
  assert.equal((await accountApplicationCardIds(bound.id, year)).has(card.id), false);
  assert.equal(await cashbookCardAllowed(bookkeeper, await book(yearBookId), locked, board), false);
});

test("cashbook manage rights: no admin shortcut on person-owned books, live re-check in transactions, closed books stay read-only", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [owner, otherAdmin, office, writer] = await db.insert(s.users).values([
    { username: `ab-owner-${suffix}`, role: "admin" as const },
    { username: `ab-other-${suffix}`, role: "admin" as const },
    { username: `ab-office-${suffix}`, role: "user" as const },
    { username: `ab-writer-${suffix}`, role: "user" as const },
  ]).returning();
  const bookId = await createCashbook(owner, `Kasse ${suffix}`, berlinYear());
  await db.update(s.cashbooks).set({ config: { ...defaultCashbookConfig, officeId: office.id } }).where(eq(s.cashbooks.id, bookId));
  await db.insert(s.cashbookAccess).values([{ cashbookId: bookId, userId: otherAdmin.id, accessLevel: "read" }]);

  // ORL-013: a non-owner admin with a read grant cannot manage a person-owned book.
  await assert.rejects(requireCashbook(otherAdmin, bookId, "manage"), /nötigen Rechte/);
  await assert.rejects(saveCashbookGrant(otherAdmin, bookId, "user", otherAdmin.id, "write"), /nötigen Rechte/);
  await assert.rejects(saveCashbookConfig(otherAdmin, bookId, 0, defaultCashbookConfig), /nötigen Rechte/);
  assert.equal((await requireCashbook(owner, bookId, "manage")).permission, "manage");

  // ORL-047: a stale session object of a deactivated owner is rejected inside the transaction.
  await db.update(s.users).set({ isActive: false }).where(eq(s.users.id, owner.id));
  await assert.rejects(saveCashbookGrant(owner, bookId, "user", writer.id, "write"), /nötigen Rechte/);
  await assert.rejects(saveCashbookConfig(owner, bookId, 0, defaultCashbookConfig), /nötigen Rechte/);
  assert.equal((await db.select().from(s.cashbookAccess).where(eq(s.cashbookAccess.userId, writer.id))).length, 0);
  await db.update(s.users).set({ isActive: true }).where(eq(s.users.id, owner.id));

  // Office processing on a closed cashbook is rejected.
  const payment = { business: false, receiptIds: [], holder: "Synthetic", iban: "DE89370400440532013000", bank: "Bank", purpose: "", place: "", date: "", cardId: null, number: "G-001", budgetTitle: "1200", amount: 100 };
  const [entry] = await db.insert(s.cashbookEntries).values({ cashbookId: bookId, creatorId: owner.id, role: "speaker", state: "posted", authorizedAt: new Date(), data: payment }).returning();
  await db.update(s.cashbooks).set({ closedAt: new Date() }).where(eq(s.cashbooks.id, bookId));
  await assert.rejects(transitionCashbook(office, entry.id, entry.revision, "office", { done: true }));
  await assert.rejects(transitionCashbook(owner, entry.id, entry.revision, "resolveFlag", {}));
  const [after] = await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id, entry.id));
  assert.equal(after.revision, entry.revision);
});

test("budget-plan warnings ignore accounts the board does not allow; finance lists mask disabled descriptive card fields", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const year = berlinYear();
  const [admin, writer] = await db.insert(s.users).values([
    { username: `ab-fin-admin-${suffix}`, role: "admin" as const },
    { username: `ab-fin-writer-${suffix}`, role: "user" as const },
  ]).returning();
  const [allowed, foreign] = await db.insert(s.accounts).values([{ name: `Erlaubt ${suffix}` }, { name: `Fremd ${suffix}` }]).returning();
  const [allowedFb, foreignFb] = await db.insert(s.financeBoards).values([
    { name: `Erlaubt ${suffix}`, ownerId: admin.id, legacySources: false, accountId: allowed.id, year },
    { name: `Fremd ${suffix}`, ownerId: admin.id, legacySources: false, accountId: foreign.id, year },
  ]).returning();
  await db.insert(s.financePlanItems).values([
    { financeBoardId: allowedFb.id, kind: "expense", haushaltstitel: "1200", title: "Material", plannedAmount: 1000, position: 0 },
    { financeBoardId: foreignFb.id, kind: "expense", haushaltstitel: "1200", title: "Geheim", plannedAmount: 1000, position: 0 },
  ]);
  const [board] = await db.insert(s.boards).values({ ownerId: admin.id, name: `Board ${suffix}`, isApplicationBoard: true, defaultAccountId: allowed.id }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Offen", position: 0 }).returning();
  await db.insert(s.boardAccounts).values({ boardId: board.id, accountId: allowed.id });
  await db.insert(s.boardAccess).values({ boardId: board.id, userId: writer.id, accessLevel: "write" });
  // Only the applicant is enabled: number and decision reference stay hidden.
  await db.insert(s.boardCardFields).values({ boardId: board.id, fieldKey: "applicant", visible: true });
  const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "Sommerfest", applicant: "Synthetic", token: randomUUID(), number: "HIDDEN-1", decisionRef: "Geheim 1/2026" }).returning();

  // ORL-012: the foreign account is not checked at all; the allowed one still warns.
  const foreignRows = [{ amount: "5000", budgetTitle: "1200", accountId: foreign.id }];
  assert.deepEqual(await budgetPlanWarnings(writer, card.id, foreignRows), []);
  assert.deepEqual(await budgetPlanWarnings(admin, card.id, foreignRows), [], "the board does not allow this account, regardless of finance rights");
  // ORL-R2-033: without finance access the classification alone would reveal headroom, so nothing is returned.
  assert.deepEqual(await budgetPlanWarnings(writer, card.id, [{ amount: "5000", budgetTitle: "1200", accountId: allowed.id }]), []);
  const allowedWarnings = await budgetPlanWarnings(admin, card.id, [{ amount: "5000", budgetTitle: "1200", accountId: allowed.id }]);
  assert.equal(allowedWarnings.length, 1);
  assert.equal(allowedWarnings[0].planned, 1000, "finance readers see the planned amount");

  // ORL-017: finance rows keep amounts/titles but mask the hidden number and decision reference.
  await db.insert(s.cardBudgetPlans).values({ cardId: card.id, allocations: [{ amount: 700, budgetTitle: "1200", accountId: allowed.id }] });
  const data = await loadFinanceData((await db.select().from(s.financeBoards).where(eq(s.financeBoards.id, allowedFb.id)))[0]);
  const row = data.cardRows.find((r) => r.id === card.id)!;
  assert.ok(row, "the application is listed");
  assert.equal(row.number, null);
  assert.equal(row.decisionRef, null);
  assert.equal(row.applicant, "Synthetic");
  assert.equal(row.approvedAmount, 700);
  assert.doesNotMatch(JSON.stringify(data), /HIDDEN-1|Geheim 1\/2026/);
});

test("report images are decoded with a pixel limit, scaled to print size and counted toward the import cap", async () => {
  const large = await sharp({ create: { width: 6000, height: 4000, channels: 3, background: "#3366cc" } }).png().toBuffer();
  const scaled = await reportImage(large, "ausweis.png");
  const meta = await sharp(scaled).metadata();
  assert.equal(meta.format, "jpeg");
  assert.ok(meta.width! <= 2480 && meta.height! <= 3508);
  // A decompression bomb beyond the pixel limit is rejected instead of decoded.
  const bomb = await sharp({ create: { width: 10000, height: 7000, channels: 3, background: "#ffffff" } }).png({ compressionLevel: 9 }).toBuffer();
  await assert.rejects(reportImage(bomb, "bombe.png"), /bombe\.png/);
  const report = await ReportPdf.create("Test");
  const chunk = new Uint8Array(100 * 1024 * 1024);
  await report.image(chunk, "image/jpeg", "a");
  await report.image(chunk, "image/jpeg", "b");
  await report.image(chunk, "image/jpeg", "c");
  await assert.rejects(report.image(chunk, "image/jpeg", "d"), /300 MB/);
});
