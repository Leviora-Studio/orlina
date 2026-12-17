// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { entryWithDocuments } from "@/lib/cashbook/documents";
import { cashbookDownloadSlots } from "@/lib/cashbook/file-limits";
import { getCurrentUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { absPath, fileResponseHeaders } from "@/lib/attachments";
import { openVerifiedFileStream } from "@/lib/file-stream";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Bitte zuerst anmelden.", { status: 401, headers });
  let originalEntry;
  try {
    ({ entry: originalEntry } = await requireCashbookEntry(user, Number((await params).id)));
  } catch {
    return new Response("Sie haben nicht die nötigen Rechte.", { status: 403, headers });
  }
  const release = cashbookDownloadSlots.tryAcquire(`user:${user.id}`);
  if (!release) {
    return new Response("Gerade werden zu viele Dateien heruntergeladen. Bitte kurz warten und erneut versuchen.", {
      status: 503,
      headers: { ...headers, "Retry-After": "15" },
    });
  }
  let handedOff = false;
  try {
    const entry = await entryWithDocuments(originalEntry);
    const id = new URL(request.url).searchParams.get("file");
    const file = id ? entry.files.find(f => f.id === id) : [...entry.files].reverse().find(f => (f.kind === "form" || f.kind === "prepared" || f.kind === "signed") && !f.obsolete);
    if (!file) return new Response("Datei nicht verfügbar.", { status: 404, headers });
    const opened = await openVerifiedFileStream(absPath(file.path), {
      expectedSha256: file.sha256,
      release,
      signal: request.signal,
    });
    handedOff = true;
    if (!opened.ok) {
      return opened.reason === "checksum_mismatch"
        ? new Response("Dateiprüfung fehlgeschlagen.", { status: 409, headers })
        : new Response("Datei nicht verfügbar.", { status: 404, headers });
    }
    return new Response(opened.stream, {
      headers: {
        ...headers,
        ...fileResponseHeaders(file.mime, file.filename),
        "Content-Length": String(opened.size),
      },
    });
  } catch {
    return new Response("Datei nicht verfügbar.", { status: 404, headers });
  } finally {
    if (!handedOff) release();
  }
}
