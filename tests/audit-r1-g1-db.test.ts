// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import "dotenv/config";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { generateToken } from "../lib/token";
import { generateApiToken } from "../lib/api-token";
import { __resetRateLimitForTests } from "../lib/rate-limit";

// Kein echter LISTEN-Client: Änderungen werden direkt auf den Emittern ausgelöst.
const realtime = globalThis as unknown as {
  __cardEmitter?: EventEmitter; __cardListenerStarted?: boolean;
  __invEmitter?: EventEmitter; __invListenerStarted?: boolean;
};
realtime.__cardListenerStarted = true;
realtime.__invListenerStarted = true;
realtime.__cardEmitter ??= new EventEmitter();
realtime.__invEmitter ??= new EventEmitter();

after(() => pool.end());
const isolated = () => assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
const ip = (n: number) => ({ "x-real-ip": `198.51.100.${n}` });
async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const r = await reader.read();
  return r.done ? null : new TextDecoder().decode(r.value);
}

test("public status streams validate tokens, are rate/quota limited and close after the card disappears", async () => {
  isolated();
  __resetRateLimitForTests();
  const { GET } = await import("../app/api/status/[token]/stream/route");
  const params = (token: string) => ({ params: Promise.resolve({ token }) });
  const req = (signal: AbortSignal | undefined, n: number) => new Request("http://localhost:3000/x", { headers: ip(n), signal });
  assert.equal((await GET(req(undefined, 1), params("../not-a-token"))).status, 404);

  const [owner] = await db.insert(s.users).values({ username: `g1-sse-${randomUUID()}` }).returning();
  const [board] = await db.insert(s.boards).values({ name: `g1-sse-${randomUUID()}`, ownerId: owner.id }).returning();
  const [status] = await db.insert(s.boardStatuses).values({ boardId: board.id, name: "Open", position: 0 }).returning();
  const token = generateToken();
  const [card] = await db.insert(s.cards).values({ boardId: board.id, statusId: status.id, title: "SSE", applicant: "A", token }).returning();
  const controllers: AbortController[] = [];
  try {
    // Kontingent je Token (10), unabhängig von der IP.
    for (let i = 0; i < 10; i++) {
      const c = new AbortController(); controllers.push(c);
      assert.equal((await GET(req(c.signal, 10 + i), params(token))).status, 200);
    }
    assert.equal((await GET(req(undefined, 30), params(token))).status, 429);
    for (const c of controllers.splice(0)) c.abort();

    const live = new AbortController(); controllers.push(live);
    const response = await GET(req(live.signal, 2), params(token));
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    await readChunk(reader); await readChunk(reader);
    realtime.__cardEmitter!.emit("change", { boardId: board.id, cardId: card.id });
    assert.equal(await readChunk(reader), "data: change\n\n");
    // Karte verschwindet → nächste Nachricht schließt den Stream statt zu senden.
    await db.delete(s.cards).where(eq(s.cards.id, card.id));
    realtime.__cardEmitter!.emit("change", { boardId: board.id, cardId: card.id });
    assert.equal(await readChunk(reader), null);
    assert.equal((await GET(req(undefined, 2), params(token))).status, 404);

    // Versuchslimit je IP gilt vor jeder Datenbankabfrage.
    __resetRateLimitForTests();
    const fresh = generateToken();
    for (let i = 0; i < 120; i++) assert.equal((await GET(req(undefined, 3), params(fresh))).status, 404);
    assert.equal((await GET(req(undefined, 3), params(fresh))).status, 429);
  } finally {
    for (const c of controllers) c.abort();
    await db.delete(s.boards).where(eq(s.boards.id, board.id));
    await db.delete(s.users).where(eq(s.users.id, owner.id));
    __resetRateLimitForTests();
  }
});

test("public inventory streams end when the inventory is hidden", async () => {
  isolated();
  __resetRateLimitForTests();
  const { GET } = await import("../app/api/inventar/[id]/stream/route");
  const [owner] = await db.insert(s.users).values({ username: `g1-inv-${randomUUID()}` }).returning();
  const [inventory] = await db.insert(s.inventoryBoards).values({ name: `g1-inv-${randomUUID()}`, ownerId: owner.id, isPublic: true }).returning();
  const live = new AbortController();
  try {
    assert.equal((await GET(new Request("http://localhost:3000/x", { headers: ip(4) }), { params: Promise.resolve({ id: "99999999999" }) })).status, 404);
    const response = await GET(new Request("http://localhost:3000/x", { headers: ip(4), signal: live.signal }), { params: Promise.resolve({ id: String(inventory.id) }) });
    assert.equal(response.status, 200);
    const reader = response.body!.getReader();
    await readChunk(reader); await readChunk(reader);
    realtime.__invEmitter!.emit("change", { boardId: inventory.id, loanId: null });
    assert.equal(await readChunk(reader), "data: change\n\n");
    await db.update(s.inventoryBoards).set({ isPublic: false }).where(eq(s.inventoryBoards.id, inventory.id));
    realtime.__invEmitter!.emit("change", { boardId: inventory.id, loanId: null });
    assert.equal(await readChunk(reader), null);
  } finally {
    live.abort();
    await db.delete(s.inventoryBoards).where(eq(s.inventoryBoards.id, inventory.id));
    await db.delete(s.users).where(eq(s.users.id, owner.id));
    __resetRateLimitForTests();
  }
});

test("public and authenticated SSE budgets are separate", async () => {
  const { cardChangeSSE, userSseQuota } = await import("../lib/sse");
  const controllers: AbortController[] = [];
  try {
    for (let i = 0; i < 250; i++) {
      const c = new AbortController(); controllers.push(c);
      assert.equal(cardChangeSSE(c.signal, () => false, undefined, { budget: "public", keys: [] }).status, 200);
    }
    assert.equal(cardChangeSSE(new AbortController().signal, () => false, undefined, { budget: "public", keys: [] }).status, 503);
    const c = new AbortController(); controllers.push(c);
    assert.equal(cardChangeSSE(c.signal, () => false, async () => true, userSseQuota(1)).status, 200);
    for (let i = 0; i < 19; i++) {
      const more = new AbortController(); controllers.push(more);
      assert.equal(cardChangeSSE(more.signal, () => false, async () => true, userSseQuota(1)).status, 200);
    }
    assert.equal(cardChangeSSE(new AbortController().signal, () => false, async () => true, userSseQuota(1)).status, 429);
    const other = new AbortController(); controllers.push(other);
    assert.equal(cardChangeSSE(other.signal, () => false, async () => true, userSseQuota(2)).status, 200);
  } finally {
    for (const c of controllers) c.abort();
  }
  // Nach dem Schließen sind alle Plätze wieder frei.
  const c = new AbortController();
  assert.equal(cardChangeSSE(c.signal, () => false, undefined, { budget: "public", keys: [] }).status, 200);
  c.abort();
});

test("the system account cannot be promoted, activated or counted as an admin", async () => {
  isolated();
  const directory = await mkdtemp(join(tmpdir(), "orlina-g1-system-"));
  const entry = join(directory, "actions.cjs");
  const context = globalThis as unknown as { __g1Admin?: s.User };
  const [actor] = await db.insert(s.users).values({ username: `g1-admin-${randomUUID()}`, role: "admin" }).returning();
  try {
    const [system] = await db.select().from(s.users).where(eq(s.users.isSystem, true));
    assert.ok(system, "system account exists");
    await build({ entryPoints: ["app/admin/users/actions.ts"], outfile: entry, platform: "node", format: "cjs", bundle: true, packages: "external", plugins: [{ name: "auth", setup(b) {
      b.onResolve({ filter: /^(@\/lib\/auth|next\/cache)$/ }, args => ({ path: args.path, namespace: "test" }));
      b.onLoad({ filter: /.*/, namespace: "test" }, args => ({ loader: "js", contents: args.path === "@/lib/auth" ? "export async function requireAdmin(){return globalThis.__g1Admin;}" : "export function revalidatePath(){}" }));
    } }] });
    const require = createRequire(import.meta.url);
    const Module = require("node:module");
    const loaded = new Module(entry, module);
    loaded.filename = entry; loaded.paths = module.paths;
    loaded._compile(await readFile(entry, "utf8"), entry);
    context.__g1Admin = actor;
    assert.deepEqual(await loaded.exports.setRoleAction(system.id, "admin", "ADMIN"), { error: "Nutzer nicht gefunden." });
    assert.deepEqual(await loaded.exports.setUserActiveAction(system.id, true, "REAKTIVIEREN"), { error: "Nutzer nicht gefunden." });
    const [after] = await db.select().from(s.users).where(eq(s.users.id, system.id));
    assert.equal(after.role, "user");
    assert.equal(after.isActive, false);
    // Auch direkt in der Datenbank nicht möglich.
    await assert.rejects(db.update(s.users).set({ role: "admin" }).where(eq(s.users.id, system.id)), (e: { cause?: { constraint?: string } }) => e.cause?.constraint === "users_system_inactive_check");
    await assert.rejects(db.update(s.users).set({ isActive: true }).where(eq(s.users.id, system.id)));
  } finally {
    await rm(directory, { recursive: true, force: true });
    await db.delete(s.users).where(eq(s.users.id, actor.id));
  }
});

test("bearer API is rate limited per IP before the token lookup and per token afterwards", async () => {
  isolated();
  __resetRateLimitForTests();
  const { authApi, API_RATE_LIMIT } = await import("../lib/api");
  const [user] = await db.insert(s.users).values({ username: `g1-api-${randomUUID()}` }).returning();
  const generated = generateApiToken();
  await db.insert(s.apiTokens).values({ userId: user.id, name: "g1", tokenHash: generated.hash, prefix: generated.prefix, scope: "read" });
  const req = (n: number, bearer?: string) => new Request("http://localhost:3000/api/v1", { headers: { ...ip(n), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) } });
  try {
    for (let i = 0; i < API_RATE_LIMIT.perIp; i++) assert.equal(((await authApi(req(5))) as Response).status, 401);
    const limited = (await authApi(req(5))) as Response;
    assert.equal(limited.status, 429);
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    for (let i = 0; i < API_RATE_LIMIT.perToken; i++) assert.ok(!((await authApi(req(6, generated.token))) instanceof Response));
    assert.equal(((await authApi(req(7, generated.token))) as Response).status, 429);
  } finally {
    await db.delete(s.users).where(eq(s.users.id, user.id));
    __resetRateLimitForTests();
  }
});

test("MCP OAuth: client IP from the last proxy hop, fragment-free redirects, replay revocation after expiry, orphan pruning, method checks", async () => {
  isolated();
  __resetRateLimitForTests();
  const { oauthRate } = await import("../lib/mcp-http");
  const hop = (first: string) => new Request("http://localhost:3000/oauth/token", { headers: { "x-forwarded-for": `${first}, 203.0.113.9` } });
  assert.equal(oauthRate(hop("1.1.1.1"), "g1-test", 2), true);
  assert.equal(oauthRate(hop("2.2.2.2"), "g1-test", 2), true);
  assert.equal(oauthRate(hop("3.3.3.3"), "g1-test", 2), false, "spoofed first hop must not create a new bucket");

  const { validRedirect, exchangeMcpToken, mcpResource, pruneMcpCredentials, tokenHash } = await import("../lib/mcp-oauth");
  assert.equal(validRedirect("https://client.example/cb"), true);
  assert.equal(validRedirect("https://client.example/cb#"), false);
  assert.equal(validRedirect("https://client.example/cb#x"), false);

  const [user] = await db.insert(s.users).values({ username: `g1-mcp-${randomUUID()}` }).returning();
  const old = new Date(Date.now() - 2 * 86400_000);
  const clients = await db.insert(s.mcpClients).values([
    { id: randomUUID(), name: "orphan-old", redirectUris: ["https://c.example/cb"], createdAt: old },
    { id: randomUUID(), name: "granted-old", redirectUris: ["https://c.example/cb"], createdAt: old },
    { id: randomUUID(), name: "orphan-new", redirectUris: ["https://c.example/cb"] },
  ]).returning();
  const [orphanOld, grantedOld, orphanNew] = clients;
  try {
    const [grant] = await db.insert(s.mcpGrants).values({ id: randomUUID(), clientId: grantedOld.id, userId: user.id, scope: "read", restricted: true }).returning();
    const verifier = "v".repeat(43), raw = `code-${randomUUID()}`;
    await db.insert(s.mcpCodes).values({
      hash: tokenHash(raw), grantId: grant.id, redirectUri: "https://c.example/cb",
      challenge: createHash("sha256").update(verifier).digest("base64url"), resource: mcpResource(),
      expiresAt: new Date(Date.now() - 60_000), consumedAt: new Date(Date.now() - 120_000),
    });
    const params = new URLSearchParams({ grant_type: "authorization_code", code: raw, client_id: grantedOld.id, redirect_uri: "https://c.example/cb", code_verifier: verifier, resource: mcpResource() });
    assert.equal(await exchangeMcpToken(params), null);
    const [revoked] = await db.select().from(s.mcpGrants).where(eq(s.mcpGrants.id, grant.id));
    assert.ok(revoked.revokedAt, "replayed consumed code revokes the grant even after expiry");

    await pruneMcpCredentials();
    const left = (await db.select({ id: s.mcpClients.id }).from(s.mcpClients).where(inArray(s.mcpClients.id, clients.map(c => c.id)))).map(c => c.id).sort();
    assert.deepEqual(left, [grantedOld.id, orphanNew.id].sort());
    assert.ok(!left.includes(orphanOld.id));

    const { GET, DELETE } = await import("../app/api/mcp/route");
    const mcpReq = (method: string, origin?: string) => new Request("http://localhost:3000/api/mcp", { method, headers: { host: new URL(mcpResource()).host, ...(origin ? { origin } : {}) } });
    assert.equal((await GET(mcpReq("GET", "https://evil.example"))).status, 403);
    assert.equal((await DELETE(mcpReq("DELETE", "https://evil.example"))).status, 403);
    assert.equal((await GET(mcpReq("GET"))).status, 401);
  } finally {
    await db.delete(s.mcpClients).where(inArray(s.mcpClients.id, clients.map(c => c.id)));
    await db.delete(s.users).where(eq(s.users.id, user.id));
    __resetRateLimitForTests();
  }
});

test("public status attachments reject malformed ids/tokens before querying and are rate limited", async () => {
  isolated();
  __resetRateLimitForTests();
  const { GET } = await import("../app/api/status/[token]/attachment/[id]/route");
  const call = (token: string, id: string, n = 8) => GET(new Request("http://localhost:3000/x", { headers: ip(n) }), { params: Promise.resolve({ token, id }) });
  assert.equal((await call(generateToken(), "2147483648")).status, 404);
  assert.equal((await call("short", "1")).status, 404);
  const token = generateToken();
  for (let i = 0; i < 120; i++) assert.equal((await call(token, "2147483647")).status, 404);
  assert.equal((await call(token, "2147483647")).status, 429);
  __resetRateLimitForTests();
});
