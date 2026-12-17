// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { randomUUID } from "node:crypto";
import { insertMcpClient, registrationSchema } from "@/lib/mcp-oauth";
import { apiJson } from "@/lib/api-card-extras";
import { oauthError, oauthJson, oauthRate } from "@/lib/mcp-http";
export const runtime = "nodejs";
/** Registrierungen je Client-IP: kurzfristig und je Tag begrenzt (anonymer Endpunkt). */
const REGISTER_PER_MINUTE = 10;
const REGISTER_PER_DAY = 30;
export async function POST(req: Request) {
  if (!oauthRate(req, "register", REGISTER_PER_MINUTE) || !oauthRate(req, "register-day", REGISTER_PER_DAY, 86_400_000))
    return oauthError(
      "temporarily_unavailable",
      "Zu viele Registrierungen.",
      429,
    );
  const parsed = registrationSchema.safeParse(await apiJson(req, 16384));
  if (!parsed.success)
    return oauthError(
      "invalid_client_metadata",
      "Name, sichere redirect_uris und PKCE-Client ohne Secret erforderlich.",
    );
  const p = parsed.data,
    id = randomUUID();
  const inserted = await insertMcpClient({ id, name: p.client_name, redirectUris: p.redirect_uris });
  if (!inserted)
    return oauthError(
      "temporarily_unavailable",
      "Registrierung derzeit nicht verfügbar.",
      503,
    );
  return oauthJson(
    { ...p, client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000) },
    201,
  );
}
