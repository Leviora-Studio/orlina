// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Download einer Bearbeitungshilfe (inoffizielle Arbeitsdatei) eines Kassenbuchvorgangs.
// Immer als Download mit der aus der Endung abgeleiteten MIME, nie inline.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookWorkingFiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { absPath, contentDisposition } from "@/lib/attachments";
import { isDbId } from "@/lib/db-id";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Bitte zuerst anmelden.", { status: 401, headers });
  const { id, fileId } = await params;
  let entry;
  try {
    ({ entry } = await requireCashbookEntry(user, Number(id)));
  } catch {
    return new Response("Sie haben nicht die nötigen Rechte.", { status: 403, headers });
  }
  try {
    const numericFileId = Number(fileId);
    const [file] = isDbId(numericFileId)
      ? await db.select().from(cashbookWorkingFiles).where(and(eq(cashbookWorkingFiles.id, numericFileId), eq(cashbookWorkingFiles.entryId, entry.id)))
      : [];
    if (!file?.path || !file.mime) return new Response("Datei nicht verfügbar.", { status: 404, headers });
    const bytes = await readFile(absPath(file.path));
    // Stored checksum (like official cashbook files): a modified file on disk is not delivered.
    if (!file.sha256 || createHash("sha256").update(bytes).digest("hex") !== file.sha256) return new Response("Die gespeicherte Datei wurde verändert.", { status: 409, headers });
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": file.mime, "Content-Disposition": contentDisposition(file.filename, "attachment") } });
  } catch {
    return new Response("Datei nicht verfügbar.", { status: 404, headers });
  }
}
