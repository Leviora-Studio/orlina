// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { cashbookBalance, defaultCashbookConfig } from "../lib/cashbook-types";
import { absPath } from "../lib/attachments";
import { postCashbookIncome, previousYearClosing, saveCashbookOpeningBalance } from "../lib/cashbook/income";
import { correctCashbookEntry, markCashbookInstructionIncorrect, transitionCashbook } from "../lib/cashbook/service";
import { buildCashbookTable } from "../lib/cashbook/export";
import { loadFinanceData } from "../lib/finance-data";
import { buildFinanceTable } from "../lib/finance-export";

after(() => pool.end());
const exists = (path: string) => access(absPath(path)).then(() => true, () => false);
const year = 2031;

test("income is booked directly, never counts as an expense and feeds balance and finance overview", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const [admin, writer, reader, office] = await db.insert(s.users).values([{ username: randomUUID(), role: "admin" }, { username: randomUUID() }, { username: randomUUID() }, { username: randomUUID() }]).returning();
  const [finance] = await db.insert(s.financeBoards).values({ name: `Einnahmen ${randomUUID()}`, ownerId: admin.id }).returning();
  await db.insert(s.financePlanItems).values([
    { financeBoardId: finance.id, kind: "income", haushaltstitel: "100", title: "Semesterbeiträge", plannedAmount: 1_000_000, position: 0 },
    { financeBoardId: finance.id, kind: "income", haushaltstitel: "190", title: "Übertrag aus dem Vorjahr", plannedAmount: 600_000, position: 1 },
    { financeBoardId: finance.id, kind: "expense", haushaltstitel: "1200", title: "Kultur", plannedAmount: 500_000, position: 2 },
  ]);
  const [book] = await db.insert(s.cashbooks).values({ name: `Einnahmenbuch ${randomUUID()}`, year, ownerId: admin.id, financeBoardId: finance.id, config: { ...defaultCashbookConfig, officeId: office.id } }).returning();
  await db.update(s.financeBoards).set({ cashbookId: book.id }).where(eq(s.financeBoards.id, finance.id));
  await db.insert(s.cashbookAccess).values([{ cashbookId: book.id, userId: writer.id, accessLevel: "write" }, { cashbookId: book.id, userId: reader.id, accessLevel: "read" }]);
  const payment = { cardId: null, business: true, number: "G1", receiptIds: [], amount: 120_000, budgetTitle: "1200", holder: "Muster", iban: "DE89370400440532013000", bank: "Bank", purpose: "", place: "", date: "" };
  const [expense] = await db.insert(s.cashbookEntries).values({ cashbookId: book.id, creatorId: writer.id, state: "posted", role: "speaker", authorizedAt: new Date(), data: payment }).returning();
  assert.equal(expense.kind, "expense", "existing bookings stay expenses");
  const income = { amount: 400_000, budgetTitle: "100", holder: "Hochschule", purpose: "Semesterbeiträge WS" };
  const row = async (id: number) => (await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id, id)))[0];
  const entries = () => db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.cashbookId, book.id));

  // Guards: confirmation, rights, values, title side, year.
  await assert.rejects(postCashbookIncome(writer, book.id, income, `${year}-03-01`, "bestätigen"), /BESTÄTIGEN/);
  await assert.rejects(postCashbookIncome(reader, book.id, income, `${year}-03-01`, "BESTÄTIGEN"), /Rechte/);
  await assert.rejects(postCashbookIncome(office, book.id, income, `${year}-03-01`, "BESTÄTIGEN"), /Rechte/);
  await assert.rejects(postCashbookIncome(writer, book.id, { ...income, amount: 0 }, `${year}-03-01`, "BESTÄTIGEN"), /Betrag/);
  await assert.rejects(postCashbookIncome(writer, book.id, { ...income, holder: " " }, `${year}-03-01`, "BESTÄTIGEN"), /Erhalten von/);
  await assert.rejects(postCashbookIncome(writer, book.id, { ...income, budgetTitle: "1200" }, `${year}-03-01`, "BESTÄTIGEN"), /Einnahmetitel/, "expense titles are no income titles");
  await assert.rejects(postCashbookIncome(writer, book.id, income, `${year + 1}-01-02`, "BESTÄTIGEN"), /Kassenbuchjahr/);
  await assert.rejects(postCashbookIncome(writer, book.id, income, "2031-02-30", "BESTÄTIGEN"), /Buchungstag/);
  assert.equal((await entries()).length, 1, "rejected attempts create nothing");

  const id = await postCashbookIncome(writer, book.id, income, `${year}-03-01`, "BESTÄTIGEN", [{ name: "Kontoauszug März.pdf", bytes: Buffer.from("%PDF-1.4 synthetic") }]);
  const posted = await row(id);
  assert.equal(posted.kind, "income");
  assert.equal(posted.state, "posted");
  assert.equal(posted.bookingDate, `${year}-03-01`);
  assert.ok(posted.bookingNumber, "income receives a booking number");
  assert.notEqual(posted.bookingNumber, expense.bookingNumber);
  assert.deepEqual({ amount: posted.data.amount, title: posted.data.budgetTitle, holder: posted.data.holder, iban: posted.data.iban, cardId: posted.data.cardId }, { amount: 400_000, title: "100", holder: "Hochschule", iban: "", cardId: null });
  assert.equal(posted.files.length, 1);
  assert.equal(posted.files[0].kind, "receipt");
  assert.ok(await exists(posted.files[0].path));
  assert.equal(posted.firstSignedAt, null, "no signatures");
  assert.equal((await pool.query("select count(*)::int as n from cashbook_activity where entry_id=$1 and type='income'", [id])).rows[0].n, 1);
  assert.equal((await pool.query("select count(*)::int as n from cashbook_archive_jobs where entry_id=$1", [id])).rows[0].n, 0);

  // Posted income is immutable; no office task, no emergency flag; database keeps the rules.
  await assert.rejects(pool.query("update cashbook_entries set kind='expense' where id=$1", [id]), /unveränderlich/);
  await assert.rejects(pool.query("update cashbook_entries set data=jsonb_set(data,'{amount}','1') where id=$1", [id]), /unveränderlich/);
  await assert.rejects(transitionCashbook(office, id, posted.revision, "office", { done: true }), /Bürokraft/);
  await assert.rejects(markCashbookInstructionIncorrect(writer, id, posted.revision, "MARKIEREN"), /Originalanweisungen/);
  await assert.rejects(pool.query("update cashbook_entries set office_done=true where id=$1", [id]), /cashbook_entries_income_posted/);
  await assert.rejects(pool.query("insert into cashbook_entries(cashbook_id,creator_id,kind,state,role,data) values($1,$2,'income','draft','finance',$3)", [book.id, writer.id, JSON.stringify(posted.data)]), /cashbook_entries_income_posted/, "income has no draft state");
  await assert.rejects(pool.query("insert into cashbook_entries(cashbook_id,creator_id,kind,state,role,data,authorized_at,corrects_id) values($1,$2,'expense','posted','finance',$3,now(),$4)", [book.id, writer.id, JSON.stringify(payment), id]), /Art der Originalbuchung/);

  // Balance, ledger export and title check keep both kinds apart.
  assert.deepEqual(cashbookBalance(null, await entries()), { opening: 0, hasOpening: false, income: 400_000, expense: 120_000, balance: 280_000 });
  const table = buildCashbookTable(await entries());
  assert.deepEqual(table.rows.map(r => !Array.isArray(r) && r.cells[1]).sort(), ["Ausgabe", "Einnahme"]);

  // Correction keeps kind and booking day; the chain's latest state counts.
  await assert.rejects(correctCashbookEntry(writer, id, posted.revision, { ...income, budgetTitle: "1200" }, "Titel", "BESTÄTIGEN"), /Einnahmetitel/);
  await assert.rejects(correctCashbookEntry(writer, id, posted.revision, income, "nichts", "BESTÄTIGEN"), /mindestens einen Buchungswert/);
  const correctionId = await correctCashbookEntry(writer, id, posted.revision, { ...income, amount: 450_000 }, "Betrag laut Kontoauszug", "BESTÄTIGEN");
  const correction = await row(correctionId);
  assert.equal(correction.kind, "income");
  assert.equal(correction.bookingDate, `${year}-03-01`);
  assert.equal(correction.correctsId, id);
  assert.equal(cashbookBalance(null, await entries()).income, 450_000);

  // Opening balance: manage only, no booking, optional income title of the plan.
  const current = async () => (await db.select().from(s.cashbooks).where(eq(s.cashbooks.id, book.id)))[0];
  await assert.rejects(saveCashbookOpeningBalance(writer, book.id, (await current()).revision, 600_000, null), /Rechte/);
  await assert.rejects(saveCashbookOpeningBalance(admin, book.id, (await current()).revision, 600_000, "1200"), /Einnahmetitel/);
  await assert.rejects(saveCashbookOpeningBalance(admin, book.id, (await current()).revision + 5, 600_000, null), /zwischenzeitlich/);
  const before = (await entries()).length;
  await saveCashbookOpeningBalance(admin, book.id, (await current()).revision, 600_000, "190");
  assert.equal((await entries()).length, before, "the opening balance creates no booking");
  assert.deepEqual([(await current()).openingBalance, (await current()).openingBalanceTitle], [600_000, "190"]);
  assert.equal(cashbookBalance((await current()).openingBalance, await entries()).balance, 600_000 + 450_000 - 120_000);

  // Finance overview: expenses unchanged by income; income tab with plan, received and balance.
  const data = await loadFinanceData((await db.select().from(s.financeBoards).where(eq(s.financeBoards.id, finance.id)))[0]);
  assert.equal(data.actual.spentTotal, 120_000, "income never counts as an expense");
  assert.equal(data.live.spentTotal, 120_000);
  assert.deepEqual(data.actual.unmatched, [], "income titles are no unmatched expense titles");
  assert.ok(data.income);
  assert.equal(data.income.bookedTotal, 450_000);
  assert.deepEqual(data.income.view.rows.map(r => [r.haushaltstitel, r.planned, r.spent]), [["100", 1_000_000, 450_000], ["190", 600_000, 600_000]]);
  assert.equal(data.income.balance, 930_000);
  assert.equal(data.income.forecastBalance, 930_000);
  const exported = buildFinanceTable("income", data);
  assert.deepEqual(exported.rows.map(r => !Array.isArray(r) && r.cells), [["100", "Semesterbeiträge", 10_000, 4_500, 5_500], ["190", "Übertrag aus dem Vorjahr", 6_000, 6_000, 0], ["", "Einnahmen gesamt", 16_000, 10_500, 5_500]]);

  // Clearing the opening balance also clears its title.
  await saveCashbookOpeningBalance(admin, book.id, (await current()).revision, null, "190");
  assert.deepEqual([(await current()).openingBalance, (await current()).openingBalanceTitle], [null, null]);
});

test("the previous year's closing balance is offered as opening balance of the next cashbook of the account", async () => {
  const [admin] = await db.insert(s.users).values([{ username: randomUUID(), role: "admin" }]).returning();
  const [account] = await db.insert(s.accounts).values({ name: `Konto ${randomUUID()}` }).returning();
  const [finance] = await db.insert(s.financeBoards).values({ name: `Vorjahr ${randomUUID()}`, ownerId: admin.id, legacySources: false, accountId: account.id, year: 2040 }).returning();
  await db.insert(s.financePlanItems).values([{ financeBoardId: finance.id, kind: "income", haushaltstitel: "100", title: "Beiträge", plannedAmount: 100_000, position: 0 }]);
  const [previous] = await db.insert(s.cashbooks).values({ name: "Vorjahr", year: 2040, ownerId: admin.id, accountId: account.id, openingBalance: 50_000, config: defaultCashbookConfig }).returning();
  const [next] = await db.insert(s.cashbooks).values({ name: "Folgejahr", year: 2041, ownerId: admin.id, accountId: account.id, config: defaultCashbookConfig }).returning();
  assert.equal(await previousYearClosing(previous), null, "no earlier cashbook");
  await postCashbookIncome(admin, previous.id, { amount: 70_000, budgetTitle: "100", holder: "Hochschule", purpose: "" }, "2040-05-02", "BESTÄTIGEN");
  await db.insert(s.cashbookEntries).values({ cashbookId: previous.id, creatorId: admin.id, state: "posted", role: "speaker", authorizedAt: new Date(), data: { cardId: null, business: true, number: "G1", receiptIds: [], amount: 20_000, budgetTitle: "1200", holder: "Muster", iban: "DE89370400440532013000", bank: "Bank", purpose: "", place: "", date: "" } });
  const closing = await previousYearClosing(next);
  assert.deepEqual(closing && [closing.year, closing.balance, closing.closed], [2040, 100_000, false]);
  // Account model: the finance overview of the account and year shows the income.
  const data = await loadFinanceData(finance);
  assert.equal(data.income?.bookedTotal, 70_000);
  assert.equal(data.income?.openingBalance, 50_000);
  assert.equal(data.income?.balance, 100_000);
  assert.equal(data.actual.spentTotal + data.actual.unmatched.reduce((sum, r) => sum + r.spent, 0), 20_000);
});
