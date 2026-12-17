// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { entryWithDocuments } from "@/lib/cashbook/documents";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { getCurrentUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { absPath, fileResponseHeaders } from "@/lib/attachments";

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
  try {
    const entry = await entryWithDocuments(originalEntry);
    const id = new URL(request.url).searchParams.get("file");
    const file = id ? entry.files.find(f => f.id === id) : [...entry.files].reverse().find(f => (f.kind === "form" || f.kind === "prepared" || f.kind === "signed") && !f.obsolete);
    if (!file) return new Response("Datei nicht verfügbar.", { status: 404, headers });
    const bytes = await readFile(absPath(file.path));
    if (createHash("sha256").update(bytes).digest("hex") !== file.sha256) return new Response("Dateiprüfung fehlgeschlagen.", { status: 409, headers });
    return new Response(new Uint8Array(bytes), { headers: { ...headers, ...fileResponseHeaders(file.mime, file.filename) } });
  } catch {
    return new Response("Datei nicht verfügbar.", { status: 404, headers });
  }
}
