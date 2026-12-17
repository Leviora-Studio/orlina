// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import {
  randomBytes,
  randomUUID,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { limitArrayLength } from "@/lib/zod-limits";
import { db } from "@/lib/db";
import {
  mcpClients,
  mcpGrants,
  mcpGrantBoards,
  mcpCodes,
  mcpTokens,
  users,
} from "@/lib/db/schema";
import { env } from "@/lib/env";
import { getAccessibleBoards } from "@/lib/authz";
import type { ApiContext } from "@/lib/api-token";
import { rateLimit } from "@/lib/rate-limit";
import { sanitizeSingleLine } from "@/lib/text";
/** Unicode-Bidi-Steuerzeichen (LRE … RLO, Isolates, LRM/RLM, ALM). */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;

export class McpGrantError extends Error {}
export class McpTokenRateLimitError extends Error {}

/** Höchstens so viele Refresh-Token-Rotationen je Freigabe und Stunde (Access-Tokens gelten 15 Min.). */
export const MCP_REFRESH_PER_HOUR = 20;
/** Obergrenze gespeicherter mcp_tokens-Zeilen je Freigabe (verhindert unbegrenztes Tabellenwachstum). */
export const MAX_MCP_TOKENS_PER_GRANT = 1000;

// Der Scope bezeichnet nur die Verbindung; die Rechte stehen in der Freigabe.
export const oauthScope = "orlina";
const acceptedScope = z.literal(oauthScope);
export function oauthOrigin() {
  return new URL(env.APP_BASE_URL).origin;
}
export function mcpResource() {
  return `${oauthOrigin()}/api/mcp`;
}
export function tokenHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}
const secret = () => randomBytes(32).toString("base64url");
export function validRedirect(value: string): boolean {
  try {
    const u = new URL(value);
    return (
      !u.username &&
      !u.password &&
      // URL.hash ist bei einem leeren Fragment („…/cb#“) ebenfalls "" —
      // RFC 6749 §3.1.2 verbietet jedes Fragment.
      !value.includes("#") &&
      // Steuerzeichen und Leerraum: new URL() entfernt bzw. kodiert sie still, gespeichert würde
      // aber der Rohwert (NUL lehnt PostgreSQL ab, Umbrüche verschleiern die Anzeige).
      !/[\u0000-\u0020\u007f]/.test(value) &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname)))
    );
  } catch {
    return false;
  }
}
export const registrationSchema = z
  .object({
    // Wird auf der Freigabeseite angezeigt: ohne Steuer- und Bidi-Steuerzeichen (keine verschleierte Identität).
    client_name: z.string().max(200).transform((value) => sanitizeSingleLine(value.replace(BIDI_CONTROLS, ""))).pipe(z.string().min(1).max(100)),
    redirect_uris: limitArrayLength(
      z.array(z.string().max(2000).refine(validRedirect)).min(1).max(10),
      10,
    ),
    token_endpoint_auth_method: z.literal("none").default("none"),
    grant_types: limitArrayLength(
      z.array(z.enum(["authorization_code", "refresh_token"])).max(10),
      10,
    ).default(["authorization_code", "refresh_token"]),
    response_types: limitArrayLength(
      z.array(z.literal("code")).max(10),
      10,
    ).default(["code"]),
    scope: acceptedScope.optional(),
  })
  .strip();
/** Zugelassenes Format für OAuth client_id (verhindert u. a. NUL-Bytes in PG-Queries). */
export const OAUTH_CLIENT_ID_RE = /^[A-Za-z0-9._-]{1,200}$/;

export const authorizationSchema = z
  .object({
    response_type: z.literal("code"),
    client_id: z.string().regex(OAUTH_CLIENT_ID_RE),
    redirect_uri: z.string().max(2000),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    state: z.string().max(2048).optional(),
    scope: acceptedScope.default(oauthScope),
    resource: z.string().max(2000),
  })
  .strict();
export type AuthorizationRequest = z.infer<typeof authorizationSchema>;
export async function validateAuthorization(input: unknown) {
  const parsed = authorizationSchema.safeParse(input);
  if (!parsed.success || parsed.data.resource !== mcpResource()) return null;
  const [client] = await db
    .select()
    .from(mcpClients)
    .where(eq(mcpClients.id, parsed.data.client_id));
  if (!client || !client.redirectUris.includes(parsed.data.redirect_uri))
    return null;
  return { request: parsed.data, client };
}

/**
 * Kurze serverseitige Ablage für besonders lange gültige /oauth/authorize-Anfragen,
 * deren Query-String das 4096-Byte-Limit des OIDC-Cookies sprengen würde.
 * Begrenzt und kurzlebig (10 Minuten, In-Process wie consumeOidcState).
 */
const PENDING_AUTH_TTL_MS = 10 * 60_000;
const MAX_PENDING_AUTH = 1000;
const MAX_PENDING_AUTH_PER_CLIENT = 16;
type PendingAuthEntry = { request: AuthorizationRequest; expiresAt: number; clientKey?: string };
const gPending = globalThis as unknown as {
  __mcpPendingAuth?: Map<string, PendingAuthEntry>;
};
const pendingAuthStore = (gPending.__mcpPendingAuth ??= new Map());

export function storePendingAuthorization(request: AuthorizationRequest, clientKey?: string): string | null {
  const now = Date.now();
  for (const [key, entry] of pendingAuthStore) if (entry.expiresAt <= now) pendingAuthStore.delete(key);
  if (clientKey) {
    let clientCount = 0;
    let oldestForClient: string | undefined;
    for (const [key, entry] of pendingAuthStore) {
      if (entry.clientKey !== clientKey) continue;
      if (!oldestForClient) oldestForClient = key;
      clientCount++;
    }
    if (clientCount >= MAX_PENDING_AUTH_PER_CLIENT && oldestForClient) {
      pendingAuthStore.delete(oldestForClient);
    }
  }
  // Voll belegter Speicher verdrängt nie fremde, noch gültige Einträge anderer Clients.
  if (pendingAuthStore.size >= MAX_PENDING_AUTH) return null;
  const id = secret();
  pendingAuthStore.set(id, { request, expiresAt: now + PENDING_AUTH_TTL_MS, clientKey });
  return id;
}

/** Nur für Tests: leert die temporäre Pending-Auth-Ablage. */
export function __resetPendingAuthorizationStoreForTests(): void {
  pendingAuthStore.clear();
}

export function readPendingAuthorization(id: string): AuthorizationRequest | null {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(id)) return null;
  const entry = pendingAuthStore.get(id);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    pendingAuthStore.delete(id);
    return null;
  }
  return entry.request;
}

export function consumePendingAuthorization(id: string): void {
  pendingAuthStore.delete(id);
}
export const grantSelectionSchema = z
  .object({
    scope: z.enum(["read", "write"]),
    allBoards: z.boolean(),
    boardIds: limitArrayLength(z.array(z.number().int().positive().max(2147483647)).max(1000), 1000),
  })
  .strict();
export type GrantSelection = z.infer<typeof grantSelectionSchema>;
export async function validateSelection(
  ctxUser: typeof users.$inferSelect,
  input: unknown,
) {
  const parsed = grantSelectionSchema.safeParse(input);
  if (!parsed.success) throw new McpGrantError("Ungültige Freigabe.");
  const p = parsed.data;
  if (p.allBoards && p.boardIds.length)
    throw new McpGrantError("Alle Boards oder einzelne Boards auswählen.");
  const allowed = new Set(
    (await getAccessibleBoards(ctxUser)).map((b) => b.id),
  );
  if (p.boardIds.some((id) => !allowed.has(id)))
    throw new McpGrantError("Mindestens ein Board ist nicht mehr zugänglich.");
  return { ...p, boardIds: [...new Set(p.boardIds)] };
}

export async function authorizeMcp(
  user: typeof users.$inferSelect,
  input: unknown,
  selection: unknown,
) {
  const auth = await validateAuthorization(input);
  if (!auth) throw new McpGrantError("Ungültige Autorisierungsanfrage.");
  const p = await validateSelection(user, selection);
  if (!p.allBoards && !p.boardIds.length)
    throw new McpGrantError("Bitte mindestens ein Board auswählen.");
  const code = secret(),
    grantId = randomUUID();
  await db.transaction(async (tx) => {
    // Serialize per-user grant creation and re-verify live account & session state.
    const [liveUser] = await tx
      .select({ id: users.id, isActive: users.isActive, isSystem: users.isSystem, sessionVersion: users.sessionVersion })
      .from(users)
      .where(eq(users.id, user.id))
      .for("update");
    if (!liveUser?.isActive || liveUser.isSystem || liveUser.sessionVersion !== user.sessionVersion) {
      throw new McpGrantError("Sitzung abgelaufen — bitte erneut anmelden.");
    }
    const [{ count }] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(mcpGrants)
      .where(
        and(eq(mcpGrants.userId, user.id), sql`${mcpGrants.revokedAt} is null`),
      );
    if (count >= 50)
      throw new McpGrantError(
        "Maximal 50 Verbindungen. Bitte zuerst eine Verbindung widerrufen.",
      );
    await tx.insert(mcpGrants).values({
      id: grantId,
      userId: user.id,
      clientId: auth.client.id,
      scope: p.scope,
      restricted: !p.allBoards,
    });
    if (p.boardIds.length)
      await tx
        .insert(mcpGrantBoards)
        .values(p.boardIds.map((boardId) => ({ grantId, boardId })));
    await tx.insert(mcpCodes).values({
      hash: tokenHash(code),
      grantId,
      redirectUri: auth.request.redirect_uri,
      challenge: auth.request.code_challenge,
      resource: auth.request.resource,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
  });
  const url = new URL(auth.request.redirect_uri);
  url.searchParams.set("code", code);
  url.searchParams.set("iss", oauthOrigin());
  if (auth.request.state !== undefined)
    url.searchParams.set("state", auth.request.state);
  return url.toString();
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function issueTokens(tx: Tx, grantId: string) {
  // Ersetzte Access-Tokens der Freigabe sofort entfernen (je Freigabe höchstens ein aktives Access-Token).
  await tx
    .delete(mcpTokens)
    .where(and(eq(mcpTokens.grantId, grantId), eq(mcpTokens.kind, "access")));
  const access = `omcp_a_${secret()}`,
    refresh = `omcp_r_${secret()}`;
  await tx.insert(mcpTokens).values([
    {
      hash: tokenHash(access),
      grantId,
      kind: "access",
      expiresAt: new Date(Date.now() + 15 * 60_000),
    },
    {
      hash: tokenHash(refresh),
      grantId,
      kind: "refresh",
      expiresAt: new Date(Date.now() + 30 * 86400_000),
    },
  ]);
  return {
    access_token: access,
    refresh_token: refresh,
    token_type: "Bearer",
    expires_in: 900,
    scope: oauthScope,
  };
}
export async function exchangeMcpToken(p: URLSearchParams) {
  if (p.get("resource") !== mcpResource() || (p.has("scope") && p.get("scope") !== oauthScope)) return null;
  const clientId = p.get("client_id");
  if (!clientId) return null;
  const kind = p.get("grant_type");
  if (kind !== "authorization_code" && kind !== "refresh_token") return null;
  const raw = p.get(kind === "authorization_code" ? "code" : "refresh_token");
  if (!raw || raw.length > 200) return null;
  // Read immutable grant identity first; lock the grant before the token/code to
  // serialize refresh, replay detection, revocation and permission edits.
  const table = kind === "authorization_code" ? mcpCodes : mcpTokens;
  const [initial] = await db
    .select({ grantId: table.grantId })
    .from(table)
    .where(eq(table.hash, tokenHash(raw)));
  if (!initial) return null;
  return db.transaction(async (tx) => {
    const [grant] = await tx
      .select()
      .from(mcpGrants)
      .where(eq(mcpGrants.id, initial.grantId))
      .for("update");
    if (!grant || grant.revokedAt || grant.clientId !== clientId) return null;
    const [user] = await tx
      .select({ active: users.isActive })
      .from(users)
      .where(eq(users.id, grant.userId));
    if (!user?.active) return null;
    if (kind === "authorization_code") {
      const [code] = await tx
        .select()
        .from(mcpCodes)
        .where(eq(mcpCodes.hash, tokenHash(raw)))
        .for("update");
      if (
        !code ||
        code.resource !== p.get("resource") ||
        code.redirectUri !== p.get("redirect_uri")
      )
        return null;
      const verifier = p.get("code_verifier") ?? "";
      if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return null;
      const challenge = createHash("sha256")
        .update(verifier)
        .digest("base64url");
      if (!timingSafeEqual(Buffer.from(challenge), Buffer.from(code.challenge)))
        return null;
      // Wiederverwendung widerruft die Verbindung — auch nach Ablauf der
      // 5 Minuten (verbrauchte Codes bleiben 24 h zur Erkennung erhalten).
      if (code.consumedAt) {
        await tx
          .update(mcpGrants)
          .set({ revokedAt: new Date() })
          .where(eq(mcpGrants.id, grant.id));
        return null;
      }
      if (code.expiresAt <= new Date()) return null;
      await tx
        .update(mcpCodes)
        .set({ consumedAt: new Date() })
        .where(eq(mcpCodes.hash, code.hash));
    } else {
      const [token] = await tx
        .select()
        .from(mcpTokens)
        .where(eq(mcpTokens.hash, tokenHash(raw)))
        .for("update");
      if (!token || token.kind !== "refresh" || token.expiresAt <= new Date())
        return null;
      if (token.usedAt) {
        await tx
          .update(mcpGrants)
          .set({ revokedAt: new Date() })
          .where(eq(mcpGrants.id, grant.id));
        return null;
      }
      // Pro-Freigabe-Ratenbegrenzung und Zeilendeckel gegen unbegrenztes Tabellenwachstum.
      if (!rateLimit(`mcp-refresh:${grant.id}`, MCP_REFRESH_PER_HOUR, 3_600_000)) {
        throw new McpTokenRateLimitError("Zu viele Aktualisierungen für diese Verbindung.");
      }
      await tx
        .delete(mcpTokens)
        .where(and(eq(mcpTokens.grantId, grant.id), lt(mcpTokens.expiresAt, new Date())));
      const [{ count }] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(mcpTokens)
        .where(eq(mcpTokens.grantId, grant.id));
      if (count >= MAX_MCP_TOKENS_PER_GRANT) {
        throw new McpTokenRateLimitError("Zu viele aktive Token-Rotationen für diese Verbindung.");
      }
      await tx
        .update(mcpTokens)
        .set({ usedAt: new Date() })
        .where(eq(mcpTokens.hash, token.hash));
    }
    return issueTokens(tx, grant.id);
  });
}
export type McpContext = ApiContext & {
  accessTokenHash: string;
  accessTokenExpiresAt: Date;
  /** Verbindung (für die Ratenbegrenzung je Freigabe); interne Testkontexte lassen sie weg. */
  grantId?: string;
};

export async function authenticateMcp(
  header: string | null,
): Promise<McpContext | null> {
  const raw = /^Bearer (omcp_a_[A-Za-z0-9_-]+)$/i.exec(header ?? "")?.[1];
  if (!raw) return null;
  return authenticateMcpTokenHash(tokenHash(raw));
}

/** Internal only: callers must first validate a signed, file-specific ticket. */
export async function authenticateMcpTokenHash(hash: string): Promise<McpContext | null> {
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  // Grant, live scope and selected boards come from one SQL snapshot.
  const rows = await db
    .select({
      token: mcpTokens,
      grant: mcpGrants,
      user: users,
      boardId: mcpGrantBoards.boardId,
    })
    .from(mcpTokens)
    .innerJoin(mcpGrants, eq(mcpTokens.grantId, mcpGrants.id))
    .innerJoin(users, eq(mcpGrants.userId, users.id))
    .leftJoin(mcpGrantBoards, eq(mcpGrantBoards.grantId, mcpGrants.id))
    .where(eq(mcpTokens.hash, hash));
  const first = rows[0];
  if (
    !first ||
    first.token.kind !== "access" ||
    first.token.expiresAt <= new Date() ||
    first.grant.revokedAt ||
    !first.user.isActive
  )
    return null;
  await db
    .update(mcpGrants)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpGrants.id, first.grant.id));
  return {
    accessTokenHash: hash,
    accessTokenExpiresAt: first.token.expiresAt,
    grantId: first.grant.id,
    user: first.user,
    scope: first.grant.scope,
    boardIds: first.grant.restricted
      ? new Set(rows.flatMap((r) => (r.boardId == null ? [] : [r.boardId])))
      : null,
    // Schreibende Handler prüfen Token, Freigabe, Person und Boards nach dem Body erneut.
    revalidate: () => authenticateMcpTokenHash(hash),
  };
}
export async function editMcpGrant(
  user: typeof users.$inferSelect,
  id: string,
  selection: unknown,
) {
  const p = await validateSelection(user, selection);
  return db.transaction(async (tx) => {
    const [liveUser] = await tx
      .select({ isActive: users.isActive, isSystem: users.isSystem, sessionVersion: users.sessionVersion })
      .from(users)
      .where(eq(users.id, user.id))
      .for("share");
    if (!liveUser?.isActive || liveUser.isSystem || liveUser.sessionVersion !== user.sessionVersion) {
      throw new McpGrantError("Sitzung abgelaufen — bitte erneut anmelden.");
    }
    const [grant] = await tx
      .select()
      .from(mcpGrants)
      .where(and(eq(mcpGrants.id, id), eq(mcpGrants.userId, user.id)))
      .for("update");
    if (!grant || grant.revokedAt)
      throw new McpGrantError("Verbindung nicht gefunden.");
    await tx
      .update(mcpGrants)
      .set({ scope: p.scope, restricted: !p.allBoards })
      .where(eq(mcpGrants.id, id));
    await tx.delete(mcpGrantBoards).where(eq(mcpGrantBoards.grantId, id));
    if (p.boardIds.length)
      await tx
        .insert(mcpGrantBoards)
        .values(p.boardIds.map((boardId) => ({ grantId: id, boardId })));
  });
}
export async function revokeMcpGrant(userId: number, id: string) {
  await db
    .update(mcpGrants)
    .set({ revokedAt: new Date() })
    .where(and(eq(mcpGrants.id, id), eq(mcpGrants.userId, userId), isNull(mcpGrants.revokedAt)));
}
export async function pruneMcpCredentials() {
  // Keep consumed refresh tokens until their original expiry for replay detection.
  await db.delete(mcpTokens).where(lt(mcpTokens.expiresAt, new Date()));
  await db
    .delete(mcpCodes)
    .where(lt(mcpCodes.expiresAt, new Date(Date.now() - 86400_000)));
  // Widerrufene Freigaben nach 24 Stunden endgültig entfernen (samt Codes, Tokens und
  // Boardauswahl). Ein danach wiederverwendeter Code oder Refresh-Token ist schlicht
  // unbekannt; sonst hielten widerrufene Freigaben ihre Registrierung für immer fest und
  // füllten den globalen Deckel von /oauth/register dauerhaft.
  await db
    .delete(mcpGrants)
    .where(lt(mcpGrants.revokedAt, new Date(Date.now() - MCP_REVOKED_GRANT_TTL_MS)));
  // Unbenutzte dynamische Registrierungen (nie eine Freigabe) nach zwei Stunden
  // entfernen, sonst füllten anonyme Registrierungen den globalen Deckel
  // (/oauth/register) dauerhaft und sperrten neue MCP-Verbindungen aus.
  await db
    .delete(mcpClients)
    .where(
      and(
        lt(mcpClients.createdAt, new Date(Date.now() - MCP_UNUSED_CLIENT_TTL_MS)),
        sql`not exists (select 1 from ${mcpGrants} where ${mcpGrants.clientId} = ${mcpClients.id})`,
      ),
    );
}

/** Aufbewahrung nie genutzter Registrierungen und globaler Deckel für /oauth/register. */
export const MCP_UNUSED_CLIENT_TTL_MS = 2 * 3600_000;
/** Aufbewahrung widerrufener Freigaben (Erkennung wiederverwendeter Codes/Tokens). */
export const MCP_REVOKED_GRANT_TTL_MS = 86400_000;
export const MCP_MAX_CLIENTS = 10_000;
/** Laufende Anmeldungen (Code 5 min) behalten ihre frische Registrierung auch bei vollem Deckel. */
const MCP_EVICTION_GRACE_MS = 15 * 60_000;

/**
 * Legt eine dynamische Registrierung an. Ist der globale Deckel erreicht, wird die
 * älteste Registrierung ohne aktive Freigabe verdrängt (statt alle neuen abzuweisen;
 * widerrufene Freigaben werden mit entfernt); nur wenn es keine solche gibt, schlägt
 * die Registrierung fehl.
 */
export async function insertMcpClient(values: { id: string; name: string; redirectUris: string[] }, executor: typeof db = db): Promise<boolean> {
  return executor.transaction(async (tx: Tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(18352026)`);
    const [{ count }] = await tx.select({ count: sql<number>`count(*)::int` }).from(mcpClients);
    if (count >= MCP_MAX_CLIENTS) {
      // Evict only if enough old, never-approved registrations can make room; otherwise change nothing.
      const needed = count - MCP_MAX_CLIENTS + 1;
      const candidates = await tx.execute<{ id: string }>(sql`select c.id from ${mcpClients} c
        where c.created_at < ${new Date(Date.now() - MCP_EVICTION_GRACE_MS)}
          and not exists (select 1 from ${mcpGrants} g where g.client_id = c.id and g.revoked_at is null)
        order by c.created_at asc limit ${needed}`);
      if (candidates.rows.length < needed) return false;
      await tx.delete(mcpClients).where(inArray(mcpClients.id, candidates.rows.map((row) => row.id)));
    }
    await tx.insert(mcpClients).values(values);
    return true;
  });
}

export function startMcpCredentialSweeper() {
  const global = globalThis as unknown as { __mcpSweeper?: NodeJS.Timeout };
  if (global.__mcpSweeper) return;
  const tick = () => {
    void pruneMcpCredentials().catch(() =>
      console.error("[mcp] Credential cleanup failed"),
    );
  };
  tick();
  global.__mcpSweeper = setInterval(tick, 3600_000);
  global.__mcpSweeper.unref();
}
