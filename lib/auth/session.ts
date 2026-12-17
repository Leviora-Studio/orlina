// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createHash } from "node:crypto";
import { getIronSession, type SessionOptions, type IronSession } from "iron-session";
import { cookies, headers } from "next/headers";
import { env } from "@/lib/env";
import { SESSION_TTL_SECONDS } from "./session-identity";

export interface SessionData {
  userId?: number;
  sessionVersion?: number;
  authExpiresAt?: number;
  ssoSubject?: string;
  refreshTokenHash?: string;
  // OIDC id_token (für RP-initiated logout / end_session id_token_hint)
  idToken?: string;
  // Access token retained only when no refresh token is issued. Such sessions
  // are bounded by its lifetime. Both token modes are revoked at logout.
  accessToken?: string;
  refreshToken?: string;
}

/** Transienter OIDC-Flow-State zwischen /login-Redirect und /callback (eigenes Cookie). */
export type OidcLoginState = {
  state: string;
  nonce: string;
  verifier: string;
  redirectUri: string;
  next: string;
};

/**
 * In Produktion mit `__Host-`-Präfix: Der Browser akzeptiert das Cookie nur mit
 * Secure, Path=/ und ohne Domain. Eine Schwester-Subdomain kann so kein
 * gleichnamiges Cookie für die Elterndomain unterschieben (Cookie Tossing).
 * Lokal (http) ohne Präfix, sonst hielte der Login dort nicht.
 */
const COOKIE_PREFIX = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const SESSION_COOKIE = `${COOKIE_PREFIX}orlina_session`;
export const OIDC_STATE_COOKIE = `${COOKIE_PREFIX}orlina_oidc`;
const OIDC_STATE_TTL_SECONDS = 10 * 60;
/**
 * Name aus der Zeit vor Orlina. Er wird nicht mehr gelesen: Mit dem Update meldet
 * sich jede Person einmal neu an. Ein noch vorhandenes altes Cookie wird beim
 * nächsten Schreiben (Anmeldung, Profilabgleich, Abmeldung) gelöscht; spätestens
 * nach 14 Tagen (maximale Sitzungsdauer) ist es ohnehin abgelaufen. Danach kann
 * auch diese Bereinigung entfallen.
 */
export const LEGACY_SESSION_COOKIE = "gremio_session";

const sessionOptions: SessionOptions = {
  password: env.AUTH_SECRET,
  cookieName: SESSION_COOKIE,
  ttl: SESSION_TTL_SECONDS,
  cookieOptions: {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
  },
};

/**
 * Secure-Flag fürs Session-Cookie. In Produktion IMMER an — der echte Client
 * erreicht die App ausschließlich über https (nginx terminiert TLS). Bewusst
 * NICHT aus dem fälschbaren `x-forwarded-proto` abgeleitet (SEC-009). Nur in der
 * lokalen Entwicklung (http) wird es protokollabhängig bestimmt, sonst hielte
 * der Login dort nicht.
 */
async function isHttps(): Promise<boolean> {
  if (process.env.NODE_ENV === "production") return true;
  const h = await headers();
  const proto = h.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  return !host.startsWith("localhost") && !host.startsWith("127.");
}

/**
 * Liest das Session-Cookie ausschließlich unter dem neuen Namen. Jedes Schreiben
 * löscht zusätzlich ein noch vorhandenes altes Cookie.
 */
type NextCookieStore = Awaited<ReturnType<typeof cookies>>;

export function withLegacySessionCleanup(
  store: Pick<NextCookieStore, "get" | "has" | "set" | "delete">,
): Pick<NextCookieStore, "get" | "set"> {
  return {
    get: (...args: Parameters<NextCookieStore["get"]>) => store.get(...args),
    set: (...args: Parameters<NextCookieStore["set"]>) => {
      const result = store.set(...args);
      if (store.has(LEGACY_SESSION_COOKIE)) store.delete(LEGACY_SESSION_COOKIE);
      return result;
    },
  };
}

export async function getSession() {
  const cookieStore = withLegacySessionCleanup(await cookies());
  const secure = await isHttps();
  return getIronSession<SessionData>(cookieStore, {
    ...sessionOptions,
    cookieOptions: { ...sessionOptions.cookieOptions, secure },
  });
}


/**
 * Login-State in einem eigenen, kurzlebigen Cookie: Ein (auch fremd ausgelöster)
 * Aufruf von /api/auth/login verändert die bestehende Anmeldung nicht und kürzt
 * nicht deren Laufzeit.
 */
async function oidcStateSession() {
  const ttl = OIDC_STATE_TTL_SECONDS;
  return getIronSession<{ oauth?: OidcLoginState }>(await cookies(), {
    password: env.AUTH_SECRET,
    cookieName: OIDC_STATE_COOKIE,
    ttl,
    cookieOptions: { httpOnly: true, sameSite: "lax", path: "/", secure: await isHttps(), maxAge: ttl },
  });
}

export async function writeOidcState(state: OidcLoginState): Promise<void> {
  const session = await oidcStateSession();
  session.oauth = state;
  await session.save();
}

export async function readOidcState(): Promise<OidcLoginState | undefined> {
  return (await oidcStateSession()).oauth;
}

export async function clearOidcState(): Promise<void> {
  (await oidcStateSession()).destroy();
}

/** Höchstlänge von `next` in UTF-8-Bytes (hält das iron-session-Cookie sicher unter 4096 Bytes). */
export const MAX_LOGIN_NEXT_BYTES = 1024;

export function sanitizeLoginNext(nextParam: string | null): string {
  if (!nextParam) return "/intern";
  // Nur app-interne Pfade ohne Steuerzeichen und unter der Cookie-Grenze zulassen.
  // "//host" und "/\host" sind protokoll-relative URLs → Open-Redirect-Gefahr.
  if (
    !nextParam.startsWith("/") ||
    nextParam.startsWith("//") ||
    nextParam.startsWith("/\\") ||
    /[\u0000-\u001F\u007F]/.test(nextParam) ||
    Buffer.byteLength(nextParam, "utf8") > MAX_LOGIN_NEXT_BYTES
  ) {
    return "/intern";
  }
  return nextParam;
}

/**
 * Serverseitiger Verbrauch des Login-State: Das State-Cookie ist zustandslos und bliebe
 * sonst bis zu seinem Ablauf wiederverwendbar (jeder Aufruf löste einen Token-Austausch am
 * SSO aus). Nur Hashes, begrenzt und mit derselben Laufzeit wie das Cookie (In-Process wie
 * das Rate-Limit: ein Container = eine Instanz).
 */
const consumedOidcStates = new Map<string, number>();
const MAX_CONSUMED_OIDC_STATES = 10_000;
export function consumeOidcState(state: string): boolean {
  const now = Date.now();
  const key = createHash("sha256").update(state).digest("hex");
  const expiry = consumedOidcStates.get(key);
  if (expiry != null && expiry > now) return false;
  if (consumedOidcStates.size >= MAX_CONSUMED_OIDC_STATES) {
    for (const [hash, until] of consumedOidcStates) if (until <= now) consumedOidcStates.delete(hash);
    if (consumedOidcStates.size >= MAX_CONSUMED_OIDC_STATES) consumedOidcStates.delete(consumedOidcStates.keys().next().value!);
  }
  consumedOidcStates.set(key, now + OIDC_STATE_TTL_SECONDS * 1000);
  return true;
}

/** Preserve the original login deadline when other actions update the cookie. */
export async function saveSession(session: IronSession<SessionData>): Promise<void> {
  const ttl = typeof session.authExpiresAt === "number"
    ? Math.max(1, Math.ceil((session.authExpiresAt - Date.now()) / 1000)) : SESSION_TTL_SECONDS;
  // The ID token is only a logout hint; reserve room for OAuth metadata.
  // The stable refresh token and verified subject are sufficient for live SSO checks.
  if (session.idToken && Buffer.byteLength(JSON.stringify(session), "utf8") > 2400) delete session.idToken;
  session.updateConfig({...sessionOptions, ttl, cookieOptions:{...sessionOptions.cookieOptions, secure:await isHttps(), maxAge:ttl}});
  await session.save();
}
