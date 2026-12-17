// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createHmac } from "node:crypto";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { rateLimit } from "@/lib/rate-limit";
import { deriveKey } from "@/lib/crypto";
import { PUBLIC_JSON_READ_TIMEOUT_MS, readLimitedBody } from "@/lib/public-api";
export function oauthJson(data: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", Pragma: "no-cache", ...extraHeaders },
  });
}
export function oauthError(error: string, description: string, status = 400) {
  return oauthJson(
    { error, error_description: description },
    status,
    status === 429 ? { "Retry-After": "60" } : undefined,
  );
}
// Dieselbe Herleitung der echten Client-IP wie überall (lib/client-ip.ts):
// X-Real-IP bzw. der LETZTE X-Forwarded-For-Eintrag, nie der fälschbare erste.
const MCP_RATE_KEY = deriveKey("mcp-rate-limit");
export function oauthRate(req: Request, scope: string, limit = 60, windowMs = 60_000) {
  const key = createHmac("sha256", MCP_RATE_KEY)
    .update(clientIpFromHeaders(req.headers))
    .digest("hex");
  return rateLimit(`mcp-${scope}:${key}`, limit, windowMs);
}
export async function oauthForm(req: Request) {
  if (
    req.headers.get("content-type")?.split(";")[0] !==
    "application/x-www-form-urlencoded"
  )
    return null;
  const body = await readLimitedBody(req, 16384, PUBLIC_JSON_READ_TIMEOUT_MS);
  if (!body.ok) return null;
  const params = new URLSearchParams(new TextDecoder().decode(body.body));
  for (const key of params.keys())
    if (params.getAll(key).length !== 1) return null;
  return params;
}
