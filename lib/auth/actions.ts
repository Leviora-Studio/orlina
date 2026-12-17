// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { getSession } from "./session";
import { buildEndSessionUrl, revokeToken } from "@/lib/oidc";
import { invalidateSsoTokens } from "./sso";

/** Lokale Session beenden und beim SSO abmelden (RP-initiated logout). */
export async function logoutAction(): Promise<void> {
  const session = await getSession();
  const idToken = session.idToken;
  const accessToken = session.accessToken;
  const refreshToken = session.refreshToken;
  // Sofort lokal beenden: Kopien des zustandslosen Cookies und offene Streams
  // gelten ab jetzt als ungültig, auch wenn der Widerruf am SSO scheitert.
  invalidateSsoTokens([refreshToken, accessToken], session.authExpiresAt);
  session.destroy();

  // Tokens am SSO widerrufen (RFC 7009) — best effort, blockiert Logout nicht.
  await revokeToken(refreshToken, "refresh_token");
  await revokeToken(accessToken, "access_token");

  // Kanonische Origin wie bei Login/Callback — nie aus (fälschbaren) Headern.
  const postLogout = `${env.APP_BASE_URL.replace(/\/+$/, "")}/`;

  redirect(await buildEndSessionUrl(idToken, postLogout));
}
