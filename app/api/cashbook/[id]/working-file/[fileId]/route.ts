// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Download einer Bearbeitungshilfe (inoffizielle Arbeitsdatei) eines Kassenbuchvorgangs.
// Immer als Download mit der aus der Endung abgeleiteten MIME, nie inline.
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookWorkingFiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { cashbookDownloadSlots } from "@/lib/cashbook/file-limits";
import { absPath, contentDisposition } from "@/lib/attachments";
import { isDbId } from "@/lib/db-id";
import { openVerifiedFileStream } from "@/lib/file-stream";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Bitte zuerst anmelden.", { status: 401, headers });
  const { id, fileId } = await params;
  let entry;
  try {
    ({ entry } = await requireCashbookEntry(user, Number(id)));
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
    const numericFileId = Number(fileId);
    const [file] = isDbId(numericFileId)
      ? await db.select().from(cashbookWorkingFiles).where(and(eq(cashbookWorkingFiles.id, numericFileId), eq(cashbookWorkingFiles.entryId, entry.id)))
      : [];
    if (!file?.path || !file.mime) return new Response("Datei nicht verfügbar.", { status: 404, headers });
    if (!file.sha256) return new Response("Die gespeicherte Datei wurde verändert.", { status: 409, headers });
    const opened = await openVerifiedFileStream(absPath(file.path), {
      expectedSha256: file.sha256,
      release,
      signal: request.signal,
    });
    handedOff = true;
    if (!opened.ok) {
      return opened.reason === "checksum_mismatch"
        ? new Response("Die gespeicherte Datei wurde verändert.", { status: 409, headers })
        : new Response("Datei nicht verfügbar.", { status: 404, headers });
    }
    return new Response(opened.stream, {
      headers: {
        ...headers,
        "Content-Type": file.mime,
        "Content-Disposition": contentDisposition(file.filename, "attachment"),
        "Content-Length": String(opened.size),
      },
    });
  } catch {
    return new Response("Datei nicht verfügbar.", { status: 404, headers });
  } finally {
    if (!handedOff) release();
  }
}
