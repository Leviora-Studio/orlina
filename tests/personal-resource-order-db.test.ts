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
import { and, eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { accessibleAreas } from "../lib/meetings/access";
import { accessibleRegisters } from "../lib/resolutions/access";
import { accessibleCashbooks } from "../lib/cashbook/access";
import { applyPersonalOrder, normalizeOrderIds, sortByPersonalOrder } from "../lib/board-order";
import { moveToTrash } from "../lib/trash";
import { purgeTestResource } from "./helpers/trash-cleanup";

after(() => pool.end());

test("applyPersonalOrder keeps the default order for unsorted items and normalizeOrderIds drops invalid input", () => {
  const items = [{ id: 5 }, { id: 3 }, { id: 9 }, { id: 1 }];
  assert.deepEqual(applyPersonalOrder(items, new Map([[9, 0], [5, 1]])).map((i) => i.id), [9, 5, 3, 1]);
  assert.deepEqual(applyPersonalOrder(items, new Map()).map((i) => i.id), [5, 3, 9, 1]);
  assert.deepEqual(normalizeOrderIds([3, "4", 3, 0, -1, 1.5, 2 ** 31, Number.NaN, null, 7]), [3, 7]);
  assert.deepEqual(normalizeOrderIds("1,2"), []);
  assert.deepEqual(normalizeOrderIds({ 0: 1, length: 1 }), []);
});

test("personal order actions store only live-visible meeting areas, sub-registers and cashbooks", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const temporary = await mkdtemp(join(tmpdir(), "orlina-personal-order-"));
  const require = createRequire(import.meta.url), Module = require("node:module");
  const entry = join(temporary, "actions.cjs");
  await build({ entryPoints: ["app/intern/actions.ts"], outfile: entry, platform: "node", format: "cjs", bundle: true, packages: "external", plugins: [{ name: "request-context", setup(builder) {
    builder.onResolve({ filter: /^@\/lib\/auth$/ }, () => ({ path: "auth", namespace: "test" }));
    builder.onResolve({ filter: /^next\/(navigation|cache)$/ }, ({ path }) => ({ path, namespace: "test" }));
    builder.onLoad({ filter: /.*/, namespace: "test" }, ({ path }) => ({ contents: path === "auth" ? 'export async function requireUser(){const u=globalThis.__orderUser;if(!u||!u.isActive)throw Error("login-required");return u;}' : 'export function revalidatePath(){} export function redirect(){throw Error("redirect")} export function notFound(){throw Error("not-found")}', loader: "js" }));
  } }] });
  const loaded = new Module(entry, module); loaded.filename = entry; loaded.paths = module.paths;
  loaded._compile(await readFile(entry, "utf8"), entry);
  const actions = loaded.exports as {
    reorderMeetingAreasAction(ids: unknown): Promise<void>;
    reorderResolutionRegistersAction(ids: unknown): Promise<void>;
    reorderCashbooksAction(ids: unknown): Promise<void>;
  };
  const context = globalThis as unknown as { __orderUser?: s.User };
  const tag = randomUUID().slice(0, 8);
  const [admin, owner, reader, outsider] = await db.insert(s.users).values(["admin", "owner", "reader", "outsider"].map((role) => ({ username: `${role}-${randomUUID()}`, role: role === "admin" ? "admin" as const : "user" as const }))).returning();
  const [group] = await db.insert(s.groups).values({ name: `Ordnung ${tag}` }).returning();
  await db.insert(s.userGroups).values({ userId: reader.id, groupId: group.id });
  const areas = await db.insert(s.meetingAreas).values(["A", "B", "C", "D"].map((n) => ({ name: `Bereich ${n} ${tag}`, ownerId: owner.id }))).returning();
  const registers = await db.insert(s.resolutionRegisters).values(["Eins", "Zwei", "Drei", "Vier"].map((n, position) => ({ name: `Register ${n} ${tag}`, position }))).returning();
  const books = await db.insert(s.cashbooks).values(["Nord", "Süd", "Ost"].map((n) => ({ name: `Kasse ${n} ${tag}`, ownerId: owner.id, config: defaultCashbookConfig }))).returning();
  const ids = <T extends { id: number }>(rows: T[]) => rows.map((r) => r.id);
  const ownAreas = async (user: s.User) => ids((await accessibleAreas(user)).filter((a) => areas.some((x) => x.id === a.id)));
  const stored = async (table: "area" | "register" | "cashbook", userId: number) => {
    const rows = table === "area"
      ? await db.select({ id: s.userMeetingAreaOrder.areaId, position: s.userMeetingAreaOrder.position }).from(s.userMeetingAreaOrder).where(eq(s.userMeetingAreaOrder.userId, userId))
      : table === "register"
        ? await db.select({ id: s.userResolutionRegisterOrder.registerId, position: s.userResolutionRegisterOrder.position }).from(s.userResolutionRegisterOrder).where(eq(s.userResolutionRegisterOrder.userId, userId))
        : await db.select({ id: s.userCashbookOrder.cashbookId, position: s.userCashbookOrder.position }).from(s.userCashbookOrder).where(eq(s.userCashbookOrder.userId, userId));
    return rows.sort((a, b) => a.position - b.position || a.id - b.id).map((r) => r.id);
  };
  const positions = async (table: "area" | "cashbook", userId: number) => {
    const rows = table === "area"
      ? await db.select({ id: s.userMeetingAreaOrder.areaId, position: s.userMeetingAreaOrder.position }).from(s.userMeetingAreaOrder).where(eq(s.userMeetingAreaOrder.userId, userId))
      : await db.select({ id: s.userCashbookOrder.cashbookId, position: s.userCashbookOrder.position }).from(s.userCashbookOrder).where(eq(s.userCashbookOrder.userId, userId));
    return Object.fromEntries(rows.map((r) => [r.id, r.position]));
  };
  try {
    // Reader sees area B (direct read grant) and C (group write grant), never A/D.
    await db.insert(s.meetingAreaAccess).values([{ areaId: areas[1].id, userId: reader.id, accessLevel: "read" }, { areaId: areas[2].id, groupId: group.id, accessLevel: "write" }]);
    context.__orderUser = reader;
    assert.deepEqual(await ownAreas(reader), [areas[1].id, areas[2].id]);
    await actions.reorderMeetingAreasAction([areas[0].id, areas[2].id, 2147483646, "x", areas[3].id, areas[1].id, areas[2].id, -4]);
    assert.deepEqual(await stored("area", reader.id), [areas[2].id, areas[1].id], "unknown, foreign and duplicate ids are ignored");
    assert.deepEqual(ids(await sortByPersonalOrder("meeting_area", reader.id, (await accessibleAreas(reader)).filter((a) => areas.some((x) => x.id === a.id)))), [areas[2].id, areas[1].id]);
    // Idempotent repetition and serialized parallel saves.
    await actions.reorderMeetingAreasAction([areas[2].id, areas[1].id]);
    await Promise.all(Array.from({ length: 8 }, (_, i) => actions.reorderMeetingAreasAction(i % 2 ? [areas[1].id, areas[2].id] : [areas[2].id, areas[1].id])));
    const parallel = await stored("area", reader.id);
    assert.equal(parallel.length, 2);
    assert.deepEqual(new Set(parallel), new Set([areas[1].id, areas[2].id]));
    // Garbage payloads do nothing and do not throw.
    await actions.reorderMeetingAreasAction("not-an-array");
    await actions.reorderMeetingAreasAction(null);
    assert.deepEqual(new Set(await stored("area", reader.id)), new Set([areas[1].id, areas[2].id]));
    // Revoked access: the area disappears from the list and later saves ignore it.
    await actions.reorderMeetingAreasAction([areas[2].id, areas[1].id]);
    await db.delete(s.meetingAreaAccess).where(and(eq(s.meetingAreaAccess.areaId, areas[1].id), eq(s.meetingAreaAccess.userId, reader.id)));
    await db.delete(s.userMeetingAreaOrder).where(eq(s.userMeetingAreaOrder.userId, reader.id));
    await actions.reorderMeetingAreasAction([areas[1].id, areas[2].id]);
    assert.deepEqual(await stored("area", reader.id), [areas[2].id]);
    // Outsider: nothing visible, nothing stored.
    context.__orderUser = outsider;
    await actions.reorderMeetingAreasAction(ids(areas));
    assert.deepEqual(await stored("area", outsider.id), []);
    // Deactivated accounts are rejected before any write.
    context.__orderUser = { ...reader, isActive: false };
    await assert.rejects(actions.reorderMeetingAreasAction([areas[2].id]), /login-required/);
    // Owner order is independent from the reader's order; unsorted areas keep the default (name) order.
    context.__orderUser = owner;
    await actions.reorderMeetingAreasAction([areas[3].id, areas[0].id]);
    assert.deepEqual(ids(await sortByPersonalOrder("meeting_area", owner.id, (await accessibleAreas(owner)).filter((a) => areas.some((x) => x.id === a.id)))), [areas[3].id, areas[0].id, areas[1].id, areas[2].id]);
    assert.deepEqual(await stored("area", reader.id), [areas[2].id]);
    // Trashed areas are not visible and cannot be (re)ordered; the stored row survives until purge.
    await moveToTrash(owner, "meeting_area", areas[3].id, "LÖSCHEN", { areaName: areas[3].name });
    await actions.reorderMeetingAreasAction([areas[0].id, areas[3].id, areas[1].id]);
    assert.deepEqual(await positions("area", owner.id), { [areas[0].id]: 0, [areas[1].id]: 1, [areas[3].id]: 0 }, "trashed area is skipped but keeps its old row");
    await purgeTestResource("meeting_area", areas[3].id);
    assert.deepEqual(await stored("area", owner.id), [areas[0].id, areas[1].id], "final purge cascades the personal order rows");

    // Sub-registers: the admin order is the default; personal order overrides only that person's view.
    await db.insert(s.resolutionRegisterAccess).values([{ registerId: registers[1].id, userId: reader.id, accessLevel: "read" }, { registerId: registers[3].id, groupId: group.id, accessLevel: "write" }]);
    const ownRegisters = async (user: s.User) => ids(await sortByPersonalOrder("resolution_register", user.id, (await accessibleRegisters(user)).filter((r) => registers.some((x) => x.id === r.id))));
    context.__orderUser = reader;
    assert.deepEqual(await ownRegisters(reader), [registers[1].id, registers[3].id]);
    await actions.reorderResolutionRegistersAction([registers[0].id, registers[3].id, registers[2].id, registers[1].id]);
    assert.deepEqual(await stored("register", reader.id), [registers[3].id, registers[1].id]);
    assert.deepEqual(await ownRegisters(reader), [registers[3].id, registers[1].id]);
    assert.deepEqual(await ownRegisters(admin), ids(registers), "other users keep the admin order");
    context.__orderUser = admin;
    await actions.reorderResolutionRegistersAction([registers[2].id]);
    assert.deepEqual(await ownRegisters(admin), [registers[2].id, registers[0].id, registers[1].id, registers[3].id], "unsorted registers follow the admin order");
    await db.update(s.resolutionRegisters).set({ position: 10 }).where(eq(s.resolutionRegisters.id, registers[0].id));
    assert.deepEqual(await ownRegisters(admin), [registers[2].id, registers[1].id, registers[3].id, registers[0].id], "admin re-sorting still applies to unsorted entries");
    context.__orderUser = outsider;
    await actions.reorderResolutionRegistersAction(ids(registers));
    assert.deepEqual(await stored("register", outsider.id), []);

    // Cashbooks: read and office-only access count as visible; trashed books are ignored.
    const [office] = await db.insert(s.users).values({ username: `office-${randomUUID()}` }).returning();
    await db.update(s.cashbooks).set({ config: { ...defaultCashbookConfig, officeId: office.id } }).where(eq(s.cashbooks.id, books[2].id));
    await db.insert(s.cashbookAccess).values([{ cashbookId: books[0].id, userId: reader.id, accessLevel: "read" }, { cashbookId: books[1].id, groupId: group.id, accessLevel: "write" }]);
    const ownBooks = async (user: s.User) => ids((await accessibleCashbooks(user)).filter((b) => books.some((x) => x.id === b.id)));
    context.__orderUser = reader;
    assert.deepEqual(new Set(await ownBooks(reader)), new Set([books[0].id, books[1].id]));
    await actions.reorderCashbooksAction([books[2].id, books[1].id, books[0].id]);
    assert.deepEqual(await stored("cashbook", reader.id), [books[1].id, books[0].id]);
    context.__orderUser = office;
    assert.deepEqual(await ownBooks(office), [books[2].id]);
    await actions.reorderCashbooksAction([books[0].id, books[2].id]);
    assert.deepEqual(await stored("cashbook", office.id), [books[2].id]);
    await moveToTrash(admin, "cashbook", books[1].id, "LÖSCHEN", { cashbookName: books[1].name });
    context.__orderUser = reader;
    await actions.reorderCashbooksAction([books[1].id, books[0].id]);
    assert.deepEqual(await positions("cashbook", reader.id), { [books[0].id]: 0, [books[1].id]: 0 }, "trashed cashbook is not re-positioned");
  } finally {
    for (const area of areas) await purgeTestResource("meeting_area", area.id);
    for (const register of registers) {
      // The shared cleanup helper does not pass register names; trash with the exact name first.
      await moveToTrash(admin, "resolution_register", register.id, "LÖSCHEN", { entityName: register.name });
      await purgeTestResource("resolution_register", register.id);
    }
    for (const book of books) await purgeTestResource("cashbook", book.id);
    assert.equal((await pool.query("select count(*)::int as n from user_meeting_area_order where area_id = any($1)", [ids(areas)])).rows[0].n, 0);
    assert.equal((await pool.query("select count(*)::int as n from user_resolution_register_order where register_id = any($1)", [ids(registers)])).rows[0].n, 0);
    assert.equal((await pool.query("select count(*)::int as n from user_cashbook_order where cashbook_id = any($1)", [ids(books)])).rows[0].n, 0);
    await rm(temporary, { recursive: true, force: true });
  }
});
