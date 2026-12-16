// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Download einer Bearbeitungshilfe (inoffizielle Arbeitsdatei) eines Kassenbuchvorgangs.
// Immer als Download mit der aus der Endung abgeleiteten MIME, nie inline.
import { readFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookWorkingFiles } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { absPath, contentDisposition } from "@/lib/attachments";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; fileId: string }> }) {
  const { id, fileId } = await params;
  try {
    const { entry } = await requireCashbookEntry(await requireUser(), Number(id));
    const numericFileId = Number(fileId);
    const [file] = Number.isSafeInteger(numericFileId) && numericFileId > 0 && numericFileId <= 2147483647
      ? await db.select().from(cashbookWorkingFiles).where(and(eq(cashbookWorkingFiles.id, numericFileId), eq(cashbookWorkingFiles.entryId, entry.id)))
      : [];
    if (!file?.path || !file.mime) return new Response("Datei nicht verfügbar.", { status: 404 });
    const bytes = await readFile(absPath(file.path));
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": file.mime, "Content-Disposition": contentDisposition(file.filename, "attachment"), "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
  } catch {
    return new Response("Sie haben nicht die nötigen Rechte.", { status: 403 });
  }
}
