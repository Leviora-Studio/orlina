// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { NextResponse, type NextRequest } from "next/server";
import { clearOidcState, consumeOidcState, getSession, readOidcState, saveSession } from "@/lib/auth/session";
import { allowRequest } from "@/lib/rate-limit";
import { exchangeCode, revokeToken, verifyIdToken } from "@/lib/oidc";
import { provisionUser } from "@/lib/auth/provision";
import { env } from "@/lib/env";
import { refreshIdentity, SESSION_TTL_SECONDS } from "@/lib/auth/session-identity";
import { checkSsoSession, invalidateSsoTokens } from "@/lib/auth/sso";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  // Kanonischer Origin aus APP_BASE_URL (nicht aus fälschbaren Headern).
  const base = env.APP_BASE_URL.replace(/\/+$/, "");
  // Jeder Callback löst einen Token-Austausch am SSO aus: je IP begrenzt (wie der Login-Start).
  if (!(await allowRequest("oidc-callback", 30, 60_000))) return new NextResponse("Zu viele Anfragen.", { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  const oauth = await readOidcState();
  const code = sp.get("code");
  const state = sp.get("state");
  // Erst den state prüfen: Ein fremder Aufruf (auch mit ?error=…) darf einen
  // laufenden Login weder abbrechen noch dessen State verbrauchen.
  const stateOk = !!oauth && !!state && state === oauth.state;
  const redirectError = (error: string) => NextResponse.redirect(`${base}/login?error=${encodeURIComponent(error)}`);
  if (!oauth || !stateOk) return redirectError("state");
  // Ein State gilt genau einmal, auch wenn das Cookie erneut gesendet wird.
  if (!consumeOidcState(oauth.state)) return redirectError("state");

  const fail = async (error: string) => {
    await clearOidcState();
    return redirectError(error);
  };

  if (sp.get("error")) return fail(sp.get("error")!);
  if (!code) return fail("state");

  try {
    const loginStartedAt = Date.now();
    const tokens = await exchangeCode(oauth.redirectUri, code, oauth.verifier);
    const claims = await verifyIdToken(tokens.id_token, oauth.nonce);
    const result = await provisionUser(claims);
    if (!result.ok) return fail(result.error);

    // Offline access is optional. A regular refresh token is also usable, but
    // remains subject to the provider's session lifetime and live revocation.
    // Without one, never let the local session outlive the access token.
    const refreshToken = tokens.refresh_token || undefined;
    if (!refreshToken && (!tokens.access_token || typeof tokens.expires_in !== "number" || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0)) return fail("sso_check");
    const identity = refreshToken ? refreshIdentity(claims.sub, refreshToken) : undefined;
    const authExpiresAt = loginStartedAt + Math.min(SESSION_TTL_SECONDS, refreshToken ? SESSION_TTL_SECONDS : tokens.expires_in!) * 1000;
    const credentials = {
      refreshToken,
      accessToken: refreshToken ? undefined : tokens.access_token,
      ssoSubject: identity?.ssoSubject,
      refreshTokenHash: identity?.refreshTokenHash,
      authExpiresAt,
    };
    if (await checkSsoSession({userId:result.userId,...credentials},claims.sub) !== "valid") return fail("sso_check");

    const session = await getSession();
    // Tokens einer früheren Anmeldung in diesem Browser werden ersetzt: lokal sofort
    // beenden und am SSO widerrufen (best effort), statt sie verwaist weiterleben zu lassen.
    const replaced = ([[session.refreshToken, "refresh_token"], [session.accessToken, "access_token"]] as const)
      .filter((entry): entry is readonly [string, "refresh_token" | "access_token"] => !!entry[0] && entry[0] !== credentials.refreshToken && entry[0] !== credentials.accessToken);
    invalidateSsoTokens(replaced.map(([token]) => token), session.authExpiresAt);
    session.userId = result.userId;
    session.sessionVersion = result.sessionVersion;
    session.idToken = tokens.id_token;
    // Explicitly replace both token modes and bindings, including stale values
    // from a previous login in this browser.
    Object.assign(session, credentials);
    await saveSession(session);
    await clearOidcState();
    for (const [token, hint] of replaced) await revokeToken(token, hint);

    const next = oauth.next || "/intern";
    return NextResponse.redirect(`${base}${next}`);
  } catch (e) {
    console.error("[oidc callback]", e instanceof Error ? e.name : "Error");
    return fail("callback");
  }
}
