// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createHash } from "node:crypto";
import { rateLimit, requestClientKey } from "@/lib/rate-limit";
import { SSE_LIMITS, type SseQuota } from "@/lib/sse";

/** Verbindungsversuche öffentlicher Live-Streams je IP und Minute (EventSource verbindet alle 5 s neu). */
export const PUBLIC_SSE_ATTEMPTS = { limit: 120, windowMs: 60_000 } as const;

/**
 * Kontingent eines ÖFFENTLICHEN Live-Streams: eigenes Budget, begrenzt je IP
 * (HMAC, nie die IP selbst) und optional je Ressource (z. B. Status-Token, nur
 * als Hash). Zählt vorab den Verbindungsversuch; `null` = Versuchslimit
 * erreicht. Vor jeder Datenbankabfrage aufrufen.
 */
export function publicSseQuota(req: Request, resource?: string, budget: "public" | "public-inventory" = "public"): SseQuota | null {
  const ip = requestClientKey("sse-public", req);
  if (!rateLimit(ip, PUBLIC_SSE_ATTEMPTS.limit, PUBLIC_SSE_ATTEMPTS.windowMs)) return null;
  const keys: SseQuota["keys"] = budget === "public"
    ? [{ key: `ip:${ip}`, limit: SSE_LIMITS.perIp }]
    : [{ key: `inv-ip:${ip}`, limit: SSE_LIMITS.perIpInventory }];
  if (resource) {
    const hash = createHash("sha256").update(resource).digest("hex").slice(0, 32);
    keys.push({ key: `res:${hash}`, limit: SSE_LIMITS.perToken });
  }
  return { budget, keys };
}

/** Antwort, wenn das Versuchslimit eines öffentlichen Streams erreicht ist. */
export function tooManySseAttempts(): Response {
  return new Response("Zu viele Verbindungsversuche.", {
    status: 429,
    headers: { "Retry-After": "60" },
  });
}
