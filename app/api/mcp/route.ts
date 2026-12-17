// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateMcp, mcpResource, oauthOrigin, oauthScope } from "@/lib/mcp-oauth";
import { createMcpServer } from "@/lib/mcp-tools";
import { readLimitedBody } from "@/lib/public-api";
import { oauthRate } from "@/lib/mcp-http";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { rateLimit } from "@/lib/rate-limit";
import { createSlotLimiter } from "@/lib/concurrency";
/** MCP-Nachrichten je Verbindung und Minute (zusätzlich zur Grenze je Client-IP). */
const MCP_GRANT_RATE_LIMIT = 300;
/** Ohne Datei-Upload genügt 1 MiB je Nachricht; Lesefreigaben laden nie hoch. */
const MCP_SMALL_BODY_BYTES = 1024 * 1024;
/** Base64-kodierte 25-MiB-Datei samt JSON-Hülle. */
const MCP_UPLOAD_BODY_BYTES = Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 65536;
/** Große Nachrichten belegen mehrere Kopien im Speicher: höchstens zwei gleichzeitig, eine je Person. */
const largeBodySlots = createSlotLimiter({ global: 2, perKey: 1 });
/** Frist zum Lesen einer großen Nachricht; ein tröpfelnder Client gibt den Platz danach frei. */
const MCP_UPLOAD_READ_TIMEOUT_MS = 120_000;
/** Frist für kleine Nachrichten. */
const MCP_SMALL_READ_TIMEOUT_MS = 30_000;
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
function unauthorized() {
  return Response.json(
    { error: "invalid_token" },
    {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer resource_metadata="${oauthOrigin()}/.well-known/oauth-protected-resource/api/mcp", scope="${oauthScope}"`,
      },
    },
  );
}
/** Origin-, Host- und Ratenprüfung für JEDE Methode, vor der Token-Abfrage. */
function rejectRequest(req: Request): Response | null {
  const origin = req.headers.get("origin");
  // Remote agents omit Origin. Browser integrations require the canonical origin;
  // no wildcard CORS and no ambient session-cookie authentication.
  if (origin && origin !== oauthOrigin())
    return Response.json({ error: "Invalid Origin" }, { status: 403 });
  if (
    (req.headers.get("host") ?? new URL(req.url).host) !==
    new URL(mcpResource()).host
  )
    return Response.json({ error: "Invalid Host" }, { status: 403 });
  if (!oauthRate(req, "requests", 300))
    return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  return null;
}
export async function POST(req: Request) {
  const rejected = rejectRequest(req);
  if (rejected) return rejected;
  const header = req.headers.get("authorization");
  const context = await authenticateMcp(header);
  if (!context) return unauthorized();
  // Zusätzlich je Verbindung begrenzen: mehrere IPs teilen sich das Kontingent einer Freigabe.
  if (!rateLimit(`mcp-grant:${context.grantId ?? context.accessTokenHash}`, MCP_GRANT_RATE_LIMIT, 60_000))
    return Response.json({ error: "Too many requests" }, { status: 429, headers: { "Retry-After": "60", "Cache-Control": "no-store" } });
  // Große Nachrichten (nur Schreibfreigaben, Datei-Upload) nur mit freiem Platz; eine fehlende
  // oder große Content-Length zählt als groß, die tatsächliche Größe begrenzt readLimitedBody.
  const rawLength = req.headers.get("content-length")?.trim();
  const declared = rawLength && /^\d+$/.test(rawLength) ? Number(rawLength) : NaN;
  const large = context.scope === "write" && !(Number.isSafeInteger(declared) && declared <= MCP_SMALL_BODY_BYTES);
  // Je Person, nicht je Freigabe: Eine Person kann viele Freigaben haben.
  const release = large ? largeBodySlots.tryAcquire(`user:${context.user.id}`) : () => {};
  if (!release)
    return Response.json({ error: "Server busy" }, { status: 503, headers: { "Retry-After": "30", "Cache-Control": "no-store" } });
  try {
    const body = await readLimitedBody(
      req,
      large ? MCP_UPLOAD_BODY_BYTES : MCP_SMALL_BODY_BYTES,
      large ? MCP_UPLOAD_READ_TIMEOUT_MS : MCP_SMALL_READ_TIMEOUT_MS,
    );
    if (!body.ok)
      return Response.json(
        { error: "Request too large or unreadable" },
        { status: 413 },
      );
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder().decode(body.body));
    } catch {
      return Response.json({ error: "Invalid JSON" }, { status: 400 });
    }
    // JSON-RPC-Batches würden bis zu 100 Werkzeugaufrufe in eine HTTP-Anfrage packen und
    // so die Ratenbegrenzung je Anfrage umgehen; MCP-Clients senden Einzelnachrichten.
    if (Array.isArray(parsed))
      return Response.json(
        { jsonrpc: "2.0", error: { code: -32600, message: "Batch requests are not supported" }, id: null },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    const server = createMcpServer(() => authenticateMcp(header));
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(req, { parsedBody: parsed });
      response.headers.set("Cache-Control", "no-store");
      return response;
    } finally {
      await server.close();
    }
  } finally {
    release();
  }
}
export async function GET(req: Request) {
  const rejected = rejectRequest(req);
  if (rejected) return rejected;
  if (!(await authenticateMcp(req.headers.get("authorization"))))
    return unauthorized();
  return new Response(null, {
    status: 405,
    headers: { Allow: "POST", "Cache-Control": "no-store" },
  });
}
export async function DELETE(req: Request) {
  return GET(req);
}
