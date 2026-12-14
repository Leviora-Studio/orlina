// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { getAccessibleFinanceBoards, canManageFinanceBoard } from "../lib/finance";
import { addYearAccount, createFiscalYear } from "../lib/fiscal-years";
import { systemUserId } from "../lib/system-user";

after(() => pool.end());

test("only admins create financial overviews (via a fiscal year); live read access includes owners and direct/group grants", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const people = await db.insert(s.users).values(["admin", "owner", "reader", "writer", "group", "coowner", "outsider", "template"].map(key => ({ username: `finance-create-${key}-${randomUUID()}`, role: key === "admin" ? "admin" as const : key === "template" ? "template_manager" as const : "user" as const }))).returning();
  const [admin, owner, reader, writer, groupReader, coowner, outsider, templateManager] = people;
  const [board] = await db.insert(s.financeBoards).values({ name: "Existing financial overview", ownerId: owner.id }).returning();
  const [group] = await db.insert(s.groups).values({ name: `finance-create-${randomUUID()}` }).returning();
  const [template] = await db.insert(s.financeTemplates).values({ name: `finance-create-${randomUUID()}` }).returning();
  const [top] = await db.insert(s.financeTemplateItems).values({ templateId: template.id, title: "Parent", kind: "expense", haushaltstitel: "1000", plannedAmount: 10000, position: 0 }).returning();
  await db.insert(s.financeTemplateItems).values({ templateId: template.id, parentId: top.id, title: "Child", kind: "expense", haushaltstitel: "1100", plannedAmount: 2500, position: 1 });
  const [account] = await db.insert(s.accounts).values({ name: `finance-create-account-${randomUUID()}` }).returning();
  const year = 3000 + Math.floor(Math.random() * 5000);

  await db.insert(s.financeBoardAccess).values([{ financeBoardId: board.id, userId: reader.id, accessLevel: "read" }, { financeBoardId: board.id, userId: writer.id, accessLevel: "write" }, { financeBoardId: board.id, groupId: group.id, accessLevel: "read" }]);
  await db.insert(s.userGroups).values({ groupId: group.id, userId: groupReader.id });
  await db.insert(s.financeBoardOwners).values({ boardId: board.id, userId: coowner.id });
  for (const person of [owner, reader, writer, groupReader, coowner]) assert.ok((await getAccessibleFinanceBoards(person)).some(row => row.id === board.id));
  for (const person of [outsider, templateManager]) assert.equal((await getAccessibleFinanceBoards(person)).length, 0);
  assert.equal(await canManageFinanceBoard(owner, board), true, "existing ownership stays valid");
  assert.equal(board.legacySources, true, "existing overviews keep the source-board model");

  const before = await db.select({ id: s.financeBoards.id }).from(s.financeBoards);
  for (const person of [owner, reader, writer, groupReader, coowner, outsider, templateManager]) await assert.rejects(createFiscalYear(person, year), /Administrationskonten/);
  await assert.rejects(createFiscalYear({ ...admin, isActive: false }, year), /Administrationskonten/);
  const yearId = await createFiscalYear(admin, year);
  for (const person of [owner, outsider, templateManager]) await assert.rejects(addYearAccount(person, yearId, account.id, { templateId: template.id }), /Administrationskonten/);
  assert.deepEqual(await db.select({ id: s.financeBoards.id }).from(s.financeBoards), before, "denied calls create no records");

  await addYearAccount(admin, yearId, account.id, { templateId: template.id });
  const [created] = await db.select().from(s.financeBoards).where(and(eq(s.financeBoards.accountId, account.id), eq(s.financeBoards.year, year)));
  assert.equal(created.ownerId, await systemUserId(), "year overviews belong to the system, not to the creating admin");
  assert.equal(created.legacySources, false, "every newly created overview uses the account model");
  const positions = await db.select().from(s.financePlanItems).where(eq(s.financePlanItems.financeBoardId, created.id));
  assert.equal(positions.length, 2);
  const copiedTop = positions.find(row => row.title === "Parent")!;
  assert.equal(positions.find(row => row.title === "Child")?.parentId, copiedTop.id);
  assert.equal(copiedTop.plannedAmount, 2500, "a title's Ansatz is the sum of its davon items");
  assert.equal(positions.find(row => row.title === "Child")?.haushaltstitel, "", "copied davon items never get an own title number");
  await assert.rejects(addYearAccount(admin, yearId, account.id), /bereits zum Haushaltsjahr/, "one overview per account and year");

  await db.delete(s.userGroups).where(eq(s.userGroups.userId, groupReader.id));
  assert.equal((await getAccessibleFinanceBoards(groupReader)).length, 0, "group revocation removes navigation eligibility");
  await db.delete(s.financeBoardAccess).where(eq(s.financeBoardAccess.userId, reader.id));
  assert.equal((await getAccessibleFinanceBoards(reader)).length, 0, "direct revocation removes navigation eligibility");
  assert.equal((await getAccessibleFinanceBoards({ ...owner, isActive: false })).length, 0);
});
