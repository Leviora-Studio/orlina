// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { getSession } from "./session";
import { buildEndSessionUrl, revokeToken } from "@/lib/oidc";

/** Lokale Session beenden und beim SSO abmelden (RP-initiated logout). */
export async function logoutAction(): Promise<void> {
  const session = await getSession();
  const idToken = session.idToken;
  const accessToken = session.accessToken;
  const refreshToken = session.refreshToken;
  session.destroy();

  // Tokens am SSO widerrufen (RFC 7009) — best effort, blockiert Logout nicht.
  await revokeToken(refreshToken, "refresh_token");
  await revokeToken(accessToken, "access_token");

  // Kanonische Origin wie bei Login/Callback — nie aus (fälschbaren) Headern.
  const postLogout = `${env.APP_BASE_URL.replace(/\/+$/, "")}/`;

  redirect(await buildEndSessionUrl(idToken, postLogout));
}
