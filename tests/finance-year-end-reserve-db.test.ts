// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../lib/db";
import {
  financeBoards, financeBoardAccess, financePlanItems, financeTemplates, financeTemplateItems,
  users, type User,
} from "../lib/db/schema";
import { loadFinanceData } from "../lib/finance-data";
import { copyFinanceTemplate } from "../lib/finance-template-copy";
import { getFinanceBudgetTitles } from "../lib/budget-title-catalog";

after(() => pool.end());

type FinanceActions = typeof import("../app/finanzen/actions");
type TemplateActions = typeof import("../app/vorlagen/finanzen/actions");

/** Bundles a server-action module with stubbed session and Next.js helpers. */
async function loadActions<T>(entryPoint: string, output: string): Promise<T> {
  const entry = join(output, `${randomUUID()}.cjs`);
  await build({
    entryPoints: [entryPoint], outfile: entry,
    platform: "node", format: "cjs", bundle: true, packages: "external",
    plugins: [{ name: "request-wrappers", setup(builder) {
      builder.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({ path: "auth", namespace: "test" }));
      builder.onResolve({ filter: /^next\/(navigation|cache)$/ }, ({ path }) => ({ path, namespace: "test" }));
      builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({
        contents: path === "auth"
          ? 'export async function requireUser(){if(!globalThis.__reserveTestUser)throw Error("login");return globalThis.__reserveTestUser;} export const requireAdmin = requireUser; export async function requireTemplateManager(){const u=await requireUser();if(u.role==="user")throw Error("not-found");return u;}'
          : 'export function notFound(){throw Error("not-found")} export function redirect(){throw Error("redirect")} export function revalidatePath(){}',
        loader: "js",
      }));
    } }],
  });
  const require = createRequire(import.meta.url);
  const Module = require("node:module");
  const loaded = new Module(entry, module);
  loaded.filename = entry;
  loaded.paths = module.paths;
  loaded._compile(await readFile(entry, "utf8"), entry);
  return loaded.exports as T;
}

const violatesReserveCheck = (error: unknown) => /year_end_reserve_check/.test(String((error as { cause?: { message?: string } }).cause?.message ?? (error as Error).message));
const form = (itemId: number | string, amount: string) => { const data = new FormData(); data.set("itemId", String(itemId)); data.set("amount", amount); return data; };

test("year-end reserves: permissions, title rules, moving, closed boards, calculations and template copy", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/, "isolated test database required");
  const output = await mkdtemp(join(tmpdir(), "orlina-finance-reserve-"));
  const finance = await loadActions<FinanceActions>("app/finanzen/actions.ts", output);
  const templates = await loadActions<TemplateActions>("app/vorlagen/finanzen/actions.ts", output);
  const context = globalThis as unknown as { __reserveTestUser?: User };
  const suffix = `finance-reserve-${randomUUID()}`;
  const [owner, writer, reader, manager, plain] = await db.insert(users).values([
    { username: `${suffix}-owner` }, { username: `${suffix}-writer` }, { username: `${suffix}-reader` },
    { username: `${suffix}-manager`, role: "template_manager" as const }, { username: `${suffix}-plain` },
  ]).returning();
  const [fb, otherFb, closedFb] = await db.insert(financeBoards).values([
    { name: `${suffix}-A`, ownerId: owner.id }, { name: `${suffix}-B`, ownerId: owner.id }, { name: `${suffix}-closed`, ownerId: owner.id },
  ]).returning();
  const [tpl] = await db.insert(financeTemplates).values({ name: `${suffix}-tpl` }).returning();
  const createdBoards = [fb.id, otherFb.id, closedFb.id];
  try {
    await db.insert(financeBoardAccess).values([
      { financeBoardId: fb.id, userId: writer.id, accessLevel: "write" as const },
      { financeBoardId: fb.id, userId: reader.id, accessLevel: "read" as const },
    ]);
    const [kultur, bildung, income, foreign] = await db.insert(financePlanItems).values([
      { financeBoardId: fb.id, kind: "expense" as const, haushaltstitel: "1200", title: "Kultur", plannedAmount: 99, position: 0 },
      { financeBoardId: fb.id, kind: "expense" as const, haushaltstitel: "1300", title: "Bildung", plannedAmount: 400, position: 1 },
      { financeBoardId: fb.id, kind: "income" as const, haushaltstitel: "0100", title: "Beiträge", plannedAmount: 5000, position: 2 },
      { financeBoardId: otherFb.id, kind: "expense" as const, haushaltstitel: "1200", title: "Fremd", plannedAmount: 100, position: 0 },
    ]).returning();
    const [davon] = await db.insert(financePlanItems).values([
      { financeBoardId: fb.id, parentId: kultur.id, kind: "expense" as const, title: "Konzerte", plannedAmount: 1000, position: 3 },
      { financeBoardId: fb.id, parentId: kultur.id, kind: "expense" as const, haushaltstitel: "1220", title: "Erstiwoche", plannedAmount: 500, position: 4 },
    ]).returning();
    const reserveOf = async (id: number) => (await db.select({ r: financePlanItems.yearEndReserve }).from(financePlanItems).where(eq(financePlanItems.id, id)))[0].r;

    // Database constraint: only top-level expense titles, 0 … 20 Mio. €.
    await assert.rejects(db.update(financePlanItems).set({ yearEndReserve: 100 }).where(eq(financePlanItems.id, davon.id)), violatesReserveCheck);
    await assert.rejects(db.update(financePlanItems).set({ yearEndReserve: 100 }).where(eq(financePlanItems.id, income.id)), violatesReserveCheck);
    await assert.rejects(db.update(financePlanItems).set({ yearEndReserve: -1 }).where(eq(financePlanItems.id, kultur.id)), violatesReserveCheck);
    await assert.rejects(db.update(financePlanItems).set({ yearEndReserve: 2_000_000_001 }).where(eq(financePlanItems.id, kultur.id)), violatesReserveCheck);

    // Permissions: readers and outsiders cannot set reserves.
    context.__reserveTestUser = reader;
    await assert.rejects(finance.saveYearEndReserveAction(fb.id, null, {}, form(kultur.id, "3,00")), /not-found/);
    await assert.rejects(finance.removeYearEndReserveAction(fb.id, kultur.id), /not-found/);
    context.__reserveTestUser = plain;
    await assert.rejects(finance.saveYearEndReserveAction(fb.id, null, {}, form(kultur.id, "3,00")), /not-found/);
    assert.equal(await reserveOf(kultur.id), null);

    // Writers set reserves on expense titles only, never on davon items, income or foreign titles.
    context.__reserveTestUser = writer;
    assert.deepEqual(await finance.saveYearEndReserveAction(fb.id, null, {}, form(kultur.id, "3,00")), { success: "Gespeichert." });
    assert.equal(await reserveOf(kultur.id), 300);
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(davon.id, "1"))).error ?? "", /Ausgaben-Haushaltstitel/);
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(income.id, "1"))).error ?? "", /Ausgaben-Haushaltstitel/);
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(foreign.id, "1"))).error ?? "", /Ausgaben-Haushaltstitel/);
    assert.equal(await reserveOf(foreign.id), null);
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(kultur.id, "9"))).error ?? "", /bereits ein Restbetrag/, "adding twice to the same title is rejected");
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(bildung.id, ""))).error ?? "", /Betrag/);
    assert.match((await finance.saveYearEndReserveAction(fb.id, null, {}, form(bildung.id, "abc"))).error ?? "", /Betrag/);
    // Editing the amount of an existing row (previous = same title).
    assert.equal((await finance.saveYearEndReserveAction(fb.id, kultur.id, {}, form(kultur.id, "2,50"))).success, "Gespeichert.");
    assert.equal(await reserveOf(kultur.id), 250);
    // Second title: several reserves at once.
    context.__reserveTestUser = owner;
    assert.equal((await finance.saveYearEndReserveAction(fb.id, null, {}, form(bildung.id, "1,00"))).success, "Gespeichert.");
    // Moving a row to a title that already has a reserve is rejected without losing either value.
    assert.match((await finance.saveYearEndReserveAction(fb.id, kultur.id, {}, form(bildung.id, "4"))).error ?? "", /bereits/);
    assert.deepEqual([await reserveOf(kultur.id), await reserveOf(bildung.id)], [250, 100]);

    // Calculations: Ansatz = davon sum, reserves reduce the free amount and warn when spending eats into them.
    const data = await loadFinanceData((await db.select().from(financeBoards).where(eq(financeBoards.id, fb.id)))[0]);
    const row = data.live.rows.find(r => r.haushaltstitel === "1200")!;
    assert.equal(row.planned, 1500);
    assert.equal(row.reserve, 250);
    assert.equal(data.live.rows.find(r => r.haushaltstitel === "1300")!.reserve, 100);
    // Catalogs for application/cashbook title selects expose codes and names only.
    const catalog = await getFinanceBudgetTitles(fb.id);
    assert.ok(catalog.length > 0);
    for (const option of catalog) {
      // Since migration 0131 titles with several davon items list them (id + label only), never amounts.
      assert.deepEqual(Object.keys(option).filter(key => key !== "davon").sort(), ["label", "value"]);
      assert.doesNotMatch(option.label, /€|2,50/, "no amounts in title catalogs");
      for (const davon of option.davon ?? []) { assert.deepEqual(Object.keys(davon).sort(), ["id", "label"]); assert.doesNotMatch(davon.label, /€|2,50/, "no amounts in davon entries"); }
    }

    // Moving a reserve to another title clears the previous one atomically.
    await db.update(financePlanItems).set({ yearEndReserve: null }).where(eq(financePlanItems.id, bildung.id));
    assert.equal((await finance.saveYearEndReserveAction(fb.id, kultur.id, {}, form(bildung.id, "7,00"))).success, "Gespeichert.");
    assert.deepEqual([await reserveOf(kultur.id), await reserveOf(bildung.id)], [null, 700]);
    // A manipulated previous id from another board is never cleared.
    await db.update(financePlanItems).set({ yearEndReserve: 50 }).where(eq(financePlanItems.id, foreign.id));
    assert.equal((await finance.saveYearEndReserveAction(fb.id, foreign.id, {}, form(kultur.id, "1"))).success, "Gespeichert.");
    assert.equal(await reserveOf(foreign.id), 50, "foreign board untouched");
    await finance.removeYearEndReserveAction(fb.id, foreign.id);
    assert.equal(await reserveOf(foreign.id), 50, "remove is scoped to the board");
    await finance.removeYearEndReserveAction(fb.id, kultur.id);
    assert.equal(await reserveOf(kultur.id), null);
    // Deleting a title removes its reserve with it; davon edits keep the reserve on the title.
    const editDavon = new FormData(); editDavon.set("title", "Konzerte"); editDavon.set("plannedAmount", "20,00");
    assert.equal((await finance.editPlanItemAction(davon.id, {}, editDavon)).success, "Gespeichert.");
    assert.equal(await reserveOf(bildung.id), 700);

    // Closed boards are read-only.
    const [closedItem] = await db.insert(financePlanItems).values({ financeBoardId: closedFb.id, kind: "expense" as const, haushaltstitel: "1", title: "x" }).returning();
    await db.update(financeBoards).set({ closedAt: new Date() }).where(eq(financeBoards.id, closedFb.id));
    await assert.rejects(finance.saveYearEndReserveAction(closedFb.id, null, {}, form(closedItem.id, "1")), /not-found/);
    await assert.rejects(db.update(financePlanItems).set({ yearEndReserve: 1 }).where(eq(financePlanItems.id, closedItem.id)), "closed trigger also blocks direct writes");

    // Template editor: template managers only; same rules; duplicate and copy keep the reserve.
    const [tKultur, tIncome] = await db.insert(financeTemplateItems).values([
      { templateId: tpl.id, kind: "expense" as const, haushaltstitel: "1200", title: "Kultur", plannedAmount: 900, position: 0 },
      { templateId: tpl.id, kind: "income" as const, haushaltstitel: "0100", title: "Beiträge", plannedAmount: 900, position: 1 },
    ]).returning();
    const [tDavon] = await db.insert(financeTemplateItems).values({ templateId: tpl.id, parentId: tKultur.id, kind: "expense" as const, title: "Konzerte", plannedAmount: 600, position: 2 }).returning();
    context.__reserveTestUser = plain;
    await assert.rejects(templates.saveTemplateYearEndReserveAction(tpl.id, null, {}, form(tKultur.id, "1")), /not-found/);
    context.__reserveTestUser = manager;
    assert.match((await templates.saveTemplateYearEndReserveAction(tpl.id, null, {}, form(tDavon.id, "1"))).error ?? "", /Ausgaben-Haushaltstitel/);
    assert.match((await templates.saveTemplateYearEndReserveAction(tpl.id, null, {}, form(tIncome.id, "1"))).error ?? "", /Ausgaben-Haushaltstitel/);
    assert.equal((await templates.saveTemplateYearEndReserveAction(tpl.id, null, {}, form(tKultur.id, "1,50"))).success, "Gespeichert.");
    await assert.rejects(db.update(financeTemplateItems).set({ yearEndReserve: 1 }).where(eq(financeTemplateItems.id, tDavon.id)), violatesReserveCheck);
    const [copyTarget] = await db.insert(financeBoards).values({ name: `${suffix}-copy`, ownerId: owner.id }).returning();
    createdBoards.push(copyTarget.id);
    await db.transaction(tx => copyFinanceTemplate(tx, tpl.id, copyTarget.id));
    const copied = await db.select().from(financePlanItems).where(eq(financePlanItems.financeBoardId, copyTarget.id));
    assert.equal(copied.find(i => i.haushaltstitel === "1200" && i.parentId == null)!.yearEndReserve, 150);
    assert.equal(copied.find(i => i.haushaltstitel === "1200" && i.parentId == null)!.plannedAmount, 600, "Ansatz = davon sum");
    assert.ok(copied.filter(i => i.parentId != null || i.kind === "income").every(i => i.yearEndReserve == null));
    await templates.removeTemplateYearEndReserveAction(tpl.id, tKultur.id);
    assert.equal((await db.select().from(financeTemplateItems).where(eq(financeTemplateItems.id, tKultur.id)))[0].yearEndReserve, null);
    assert.equal((await db.select().from(financePlanItems).where(eq(financePlanItems.financeBoardId, copyTarget.id))).find(i => i.parentId == null && i.kind === "expense")!.yearEndReserve, 150, "the copy is independent of the template");
  } finally {
    context.__reserveTestUser = undefined;
    await db.update(financeBoards).set({ closedAt: null }).where(eq(financeBoards.id, closedFb.id)).catch(() => undefined);
    await db.delete(financeBoards).where(inArray(financeBoards.id, createdBoards)).catch(() => undefined);
    await db.delete(financeTemplates).where(eq(financeTemplates.id, tpl.id));
    await db.delete(users).where(inArray(users.username, [owner, writer, reader, manager, plain].map(u => u.username))).catch(() => undefined); // a closed board cannot be deleted
    await rm(output, { recursive: true, force: true });
  }
});
