// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
//
// Regressionen zu den Inventar-Befunden der Sicherheitsprüfung (Runde 1):
// Feldsichtbarkeit im Gesamtinventar und öffentlich (Gruppe), Bestandsschutz
// bei der Aktivierung von Leihvorgängen, Endzustände in der Kartensynchronisation,
// Auswahloptionen fremder Inventare, Längengrenzen und int32-IDs.
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import {
  boardStatuses,
  cards,
  inventoryBoardFields,
  inventoryBoards,
  inventoryItemCategories,
  inventoryItems,
  inventoryLoanItems,
  inventoryLoans,
  inventoryOptions,
  users,
} from "../lib/db/schema";
import { createLoanBoardForInventory } from "../lib/boards";
import { isDbId, MAX_DB_ID } from "../lib/db-id";
import { getInventoryBoardById } from "../lib/inventory";
import { createInventoryItem, getInventoryItemById, InventoryItemInputError, updateInventoryItem, type ItemInput } from "../lib/inventory-items";
import {
  approveLoan,
  createLoan,
  getLoanById,
  LoanCapacityError,
  loanCardMoveError,
  returnLoan,
  syncLoanFromCard,
} from "../lib/inventory-loans";
import { getOverviewItems, getOverviewMinPrice, setOverviewMinPrice } from "../lib/inventory-overview";
import { getPublicBoardData, getPublicInventoryBoardById, publicGroupsEnabled } from "../lib/inventory-public";
import { generateToken } from "../lib/token";

const cleanups: (() => Promise<void>)[] = [];
after(async () => {
  for (const fn of cleanups.reverse()) await fn().catch(() => {});
  await pool.end();
});

function guard() {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
}

async function owner() {
  const [u] = await db.insert(users).values({ username: `audit-d-${randomUUID()}` }).returning();
  cleanups.push(async () => { await db.delete(users).where(eq(users.id, u.id)); });
  return u;
}

async function inventory(ownerId: number, extra: Partial<typeof inventoryBoards.$inferInsert> = {}) {
  const [inv] = await db.insert(inventoryBoards).values({ name: `Audit D ${randomUUID()}`, ownerId, ...extra }).returning();
  cleanups.push(async () => { await db.delete(inventoryBoards).where(eq(inventoryBoards.id, inv.id)); });
  return inv;
}

async function showFields(boardId: number, keys: string[]) {
  if (keys.length) await db.insert(inventoryBoardFields).values(keys.map((fieldKey) => ({ boardId, fieldKey, visible: true })));
}

const baseItem: ItemInput = {
  name: "Gegenstand", groupName: null, quantity: 1, number: null, serialNumber: null,
  condition: "active", conditionNote: null, lendable: true, locationId: null, price: null,
  purchaseDate: null, vendor: null, notes: null, categoryIds: [],
};

test("int32 IDs: oversized IDs are rejected before reaching PostgreSQL", async () => {
  guard();
  assert.equal(isDbId(1), true);
  assert.equal(isDbId(MAX_DB_ID), true);
  for (const bad of [0, -1, MAX_DB_ID + 1, 1.5, Number.NaN, "1", null]) assert.equal(isDbId(bad), false);
  assert.equal(await getInventoryItemById(MAX_DB_ID + 1), undefined);
  assert.equal(await getLoanById(MAX_DB_ID + 1), undefined);
  assert.equal(await getInventoryBoardById(MAX_DB_ID + 1), undefined);
  assert.equal(await getPublicInventoryBoardById(MAX_DB_ID + 1), undefined);
});

test("asset overview masks per-board hidden fields and excludes hidden prices from the total", async () => {
  guard();
  const u = await owner();
  const shown = await inventory(u.id, { includeInOverview: true });
  const hidden = await inventory(u.id, { includeInOverview: true });
  await showFields(shown.id, ["number", "serial_number", "price", "purchase_date", "vendor"]);
  await showFields(hidden.id, ["number"]);
  const [a] = await db.insert(inventoryItems).values({ boardId: shown.id, name: "Sichtbar", price: 70000, serialNumber: "SER-OPEN", vendor: "Händler offen", purchaseDate: "2026-01-02" }).returning();
  const [b] = await db.insert(inventoryItems).values({ boardId: hidden.id, name: "Verborgen", price: 123457, serialNumber: "SER-SECRET", vendor: "Händler geheim", purchaseDate: "2026-03-04", number: "INV-1" }).returning();
  const previousMin = await getOverviewMinPrice();
  await setOverviewMinPrice(0);
  try {
    const masked = await getOverviewItems();
    const rowA = masked.items.find((r) => r.itemId === a.id)!;
    const rowB = masked.items.find((r) => r.itemId === b.id)!;
    assert.equal(rowA.price, 70000);
    assert.equal(rowA.serialNumber, "SER-OPEN");
    assert.deepEqual([rowB.price, rowB.serialNumber, rowB.vendor, rowB.purchaseDate, rowB.number], [null, null, null, null, "INV-1"]);
    assert.equal(JSON.stringify(masked).includes("SER-SECRET"), false);
    assert.ok(masked.hiddenPrices >= 1);
    await db.insert(inventoryBoardFields).values({ boardId: hidden.id, fieldKey: "price", visible: true });
    const unmasked = await getOverviewItems();
    assert.equal(unmasked.total - masked.total, 123457, "hidden price is not part of the total");
    assert.equal(unmasked.hiddenPrices, masked.hiddenPrices - 1);
  } finally {
    await setOverviewMinPrice(previousMin);
  }
});

test("public inventory hides group names when the group field is disabled", async () => {
  guard();
  const u = await owner();
  const inv = await inventory(u.id, { isPublic: true });
  await db.insert(inventoryItems).values({ boardId: inv.id, name: "Stuhl", groupName: "Interne Gruppe" });
  const hidden = await getPublicBoardData(inv.id);
  assert.equal(hidden.items[0].groupName, null);
  assert.equal(JSON.stringify(hidden).includes("Interne Gruppe"), false);
  assert.equal(await publicGroupsEnabled(inv.id), false);
  await showFields(inv.id, ["group"]);
  assert.equal((await getPublicBoardData(inv.id)).items[0].groupName, "Interne Gruppe");
  assert.equal(await publicGroupsEnabled(inv.id), true);
});

test("item options must belong to the same inventory and have the matching kind", async () => {
  guard();
  const u = await owner();
  const mine = await inventory(u.id);
  const foreign = await inventory(u.id);
  const [myLoc, myCat] = await db.insert(inventoryOptions).values([
    { boardId: mine.id, kind: "location", name: "Raum 1" },
    { boardId: mine.id, kind: "category", name: "Möbel" },
  ]).returning();
  const [foreignLoc, foreignCat] = await db.insert(inventoryOptions).values([
    { boardId: foreign.id, kind: "location", name: "Fremder Raum" },
    { boardId: foreign.id, kind: "category", name: "Fremde Kategorie" },
  ]).returning();
  await assert.rejects(createInventoryItem(mine.id, u.id, { ...baseItem, locationId: foreignLoc.id }), InventoryItemInputError);
  await assert.rejects(createInventoryItem(mine.id, u.id, { ...baseItem, categoryIds: [foreignCat.id] }), InventoryItemInputError);
  await assert.rejects(createInventoryItem(mine.id, u.id, { ...baseItem, locationId: myCat.id }), InventoryItemInputError, "wrong kind");
  await assert.rejects(createInventoryItem(mine.id, u.id, { ...baseItem, categoryIds: [MAX_DB_ID + 1] }), InventoryItemInputError);
  const id = await createInventoryItem(mine.id, u.id, { ...baseItem, locationId: myLoc.id, categoryIds: [myCat.id, myCat.id] });
  assert.equal((await db.select().from(inventoryItemCategories).where(eq(inventoryItemCategories.itemId, id))).length, 1, "duplicates are collapsed");
  await assert.rejects(updateInventoryItem(id, { locationId: foreignLoc.id }), InventoryItemInputError);
  await assert.rejects(updateInventoryItem(id, { categoryIds: [foreignCat.id] }), InventoryItemInputError);
  const [stored] = await db.select().from(inventoryItems).where(eq(inventoryItems.id, id));
  assert.equal(stored.locationId, myLoc.id);
});

test("loan input is clamped to the documented maximum lengths", async () => {
  guard();
  const u = await owner();
  const inv = await inventory(u.id);
  const [item] = await db.insert(inventoryItems).values({ boardId: inv.id, name: "Beamer" }).returning();
  const loanId = await createLoan([{ itemId: item.id, quantity: 1 }], u.id, {
    borrower: "B".repeat(300), borrowerEmail: null, purpose: "P".repeat(600), startDate: null, endDate: null, notes: null,
  });
  const [loan] = await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, loanId));
  assert.equal(loan.borrower.length, 200);
  assert.equal(loan.purpose?.length, 500);
});

test("approveLoan requires a signed, untracked request and free stock; returnLoan only ends active untracked loans", async () => {
  guard();
  const u = await owner();
  const inv = await inventory(u.id);
  const [item] = await db.insert(inventoryItems).values({ boardId: inv.id, name: "Zelt", quantity: 1 }).returning();
  const request = async (status: string) => {
    const [loan] = await db.insert(inventoryLoans).values({ itemId: item.id, status, borrower: "Anfrage", requestedQuantity: 1 }).returning();
    await db.insert(inventoryLoanItems).values({ loanId: loan.id, itemId: item.id, quantity: 1 });
    return loan.id;
  };
  const statusOf = async (id: number) => (await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, id)))[0];

  const unsigned = await request("contract_provided");
  await approveLoan(unsigned);
  assert.equal((await statusOf(unsigned)).status, "contract_provided", "unsigned requests cannot be approved");

  const first = await request("contract_signed");
  const second = await request("contract_signed");
  await approveLoan(first);
  assert.equal((await statusOf(first)).status, "active");
  await assert.rejects(approveLoan(second), LoanCapacityError, "stock is already lent");
  assert.equal((await statusOf(second)).status, "contract_signed");

  const rejected = await request("rejected");
  await returnLoan(rejected);
  assert.equal((await statusOf(rejected)).status, "rejected", "terminal states are not resurrected");
  await returnLoan(first);
  const returned = await statusOf(first);
  assert.equal(returned.status, "returned");
  assert.ok(returned.returnedAt);
  await approveLoan(second);
  assert.equal((await statusOf(second)).status, "active", "returned stock is free again");
});

test("card-led loans: moving into the lending column is gated by free stock; terminal loans ignore card moves", async () => {
  guard();
  const u = await owner();
  const inv = await inventory(u.id);
  await createLoanBoardForInventory(inv, `${inv.name} – Vorgänge`);
  const [cfg] = await db.select().from(inventoryBoards).where(eq(inventoryBoards.id, inv.id));
  const cols = await db.select().from(boardStatuses).where(eq(boardStatuses.boardId, cfg.loanBoardId!)).orderBy(boardStatuses.position);
  const firstCol = cols[0];
  const activeId = cfg.loanActiveStatusId!;
  const returnedId = cfg.loanReturnedStatusId!;
  const [item] = await db.insert(inventoryItems).values({ boardId: inv.id, name: "Bierbank", quantity: 1 }).returning();
  const trackedLoan = async (status: string) => {
    const [card] = await db.insert(cards).values({ boardId: cfg.loanBoardId!, statusId: firstCol.id, title: "Bierbank", applicant: "Karte", token: generateToken() }).returning();
    const [loan] = await db.insert(inventoryLoans).values({ itemId: item.id, status, borrower: "Karte", requestedQuantity: 1, cardId: card.id }).returning();
    await db.insert(inventoryLoanItems).values({ loanId: loan.id, itemId: item.id, quantity: 1 });
    return { card, loan };
  };
  const moveError = (cardId: number, statusId: number) => db.transaction((tx) => loanCardMoveError(tx, cardId, statusId));

  const a = await trackedLoan("contract_signed");
  const b = await trackedLoan("contract_signed");
  assert.equal(await moveError(a.card.id, activeId), null);
  await db.update(cards).set({ statusId: activeId }).where(eq(cards.id, a.card.id));
  assert.equal(await moveError(a.card.id, activeId), null, "already in the lending column");
  assert.match((await moveError(b.card.id, activeId)) ?? "", /Nicht genug freier Bestand/);
  assert.equal(await moveError(b.card.id, returnedId), null, "only the lending column is gated");

  // Terminal states: never counted, never resurrected by card moves.
  const w = await trackedLoan("withdrawn");
  assert.equal(await moveError(w.card.id, activeId), null);
  await db.update(cards).set({ statusId: returnedId }).where(eq(cards.id, w.card.id));
  await syncLoanFromCard(w.card.id, returnedId);
  let [wl] = await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, w.loan.id));
  assert.equal(wl.status, "withdrawn");
  assert.equal(wl.returnedAt, null);
  await db.update(cards).set({ statusId: firstCol.id }).where(eq(cards.id, w.card.id));
  await syncLoanFromCard(w.card.id, firstCol.id);
  [wl] = await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, w.loan.id));
  assert.equal(wl.status, "withdrawn");

  // Tracked loans are not approved/returned outside the board.
  await approveLoan(b.loan.id);
  assert.equal((await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, b.loan.id)))[0].status, "contract_signed");
  await db.update(inventoryLoans).set({ status: "active" }).where(eq(inventoryLoans.id, a.loan.id));
  await returnLoan(a.loan.id);
  assert.equal((await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, a.loan.id)))[0].status, "active");

  // Once A leaves the lending column, B may enter it.
  await db.update(cards).set({ statusId: returnedId }).where(eq(cards.id, a.card.id));
  await syncLoanFromCard(a.card.id, returnedId);
  const [returnedA] = await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, a.loan.id));
  assert.equal(returnedA.status, "returned");
  assert.ok(returnedA.returnedAt);
  assert.equal(await moveError(b.card.id, activeId), null);

  // Race window: A's card goes back into the lending column and that move has
  // committed, but syncLoanFromCard (separate transaction) has not yet cleared
  // returnedAt. The card position alone must already occupy the stock.
  await db.update(cards).set({ statusId: activeId }).where(eq(cards.id, a.card.id));
  assert.match((await moveError(b.card.id, activeId)) ?? "", /Nicht genug freier Bestand/, "pending sync still occupies stock");
  await syncLoanFromCard(a.card.id, activeId);
  const [resumedA] = await db.select().from(inventoryLoans).where(eq(inventoryLoans.id, a.loan.id));
  assert.deepEqual([resumedA.status, resumedA.returnedAt], ["active", null]);
  assert.match((await moveError(b.card.id, activeId)) ?? "", /Nicht genug freier Bestand/);
});
