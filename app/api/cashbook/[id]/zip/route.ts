// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { entryWithDocuments } from "@/lib/cashbook/documents";
import { readFile, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { getCurrentUser, reloadLiveUser } from "@/lib/auth";
import { requireCashbookEntry } from "@/lib/cashbook/access";
import { absPath, contentDisposition } from "@/lib/attachments";
import { ZIP_MAX_TOTAL_BYTES } from "@/lib/constants";
import { allowReport, downloadZipSlots, REPORT_RATE_LIMIT_MESSAGE, ZIP_BUSY_MESSAGE } from "@/lib/reports/limits";
import { zipAsync } from "@/lib/zip";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** Eindeutiger ZIP-Eintragsname: bei Kollision „ (2)“, „ (3)“ … vor der Endung. */
function uniqueName(name: string, used: Set<string>): string {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Bitte zuerst anmelden.", { status: 401, headers });
  if (!allowReport(user.id)) return new Response(REPORT_RATE_LIMIT_MESSAGE, { status: 429, headers: { ...headers, "Retry-After": "60" } });
  let originalEntry;
  try {
    ({ entry: originalEntry } = await requireCashbookEntry(user, Number((await params).id)));
  } catch {
    return new Response("Download nicht verfügbar oder kein Zugriff.", { status: 403, headers });
  }
  const release = downloadZipSlots.tryAcquire(`user:${user.id}`);
  if (!release) return new Response(ZIP_BUSY_MESSAGE, { status: 503, headers: { ...headers, "Retry-After": "30" } });
  try {
    const entry = await entryWithDocuments(originalEntry);
    // Alles wird im Speicher gepackt: Gesamtgröße vor dem Lesen deckeln (RAM-/Zip64-Schutz).
    let total = 0;
    for (const file of entry.files) total += (await stat(absPath(file.path))).size;
    if (total > ZIP_MAX_TOTAL_BYTES) return new Response("Die Unterlagen sind zu groß für ein gemeinsames ZIP.", { status: 413, headers });
    const files = [], used = new Set<string>();
    for (const file of entry.files) {
      const data = await readFile(absPath(file.path));
      if (createHash("sha256").update(data).digest("hex") !== file.sha256) return new Response("Dateiprüfung fehlgeschlagen.", { status: 409, headers });
      files.push({ name: uniqueName(`${file.sourceAttachmentId ? `source-${file.sourceAttachmentId}` : file.id.slice(0, 8)}_${file.filename.replace(/[\\/]/g, "_")}`, used), data });
    }
    const filename = `${(entry.bookingNumber ?? `Vorgang-${entry.id}`).replace(/[\\/\r\n]/g, "_")}.zip`;
    const archive = await zipAsync(files);
    // Live-Prüfung nach dem langsamen Packen: entzogener Zugriff/Deaktivierung erhält das ZIP nicht.
    const liveUser = await reloadLiveUser(user);
    if (!liveUser) return new Response("Download nicht verfügbar oder kein Zugriff.", { status: 403, headers });
    try {
      await requireCashbookEntry(liveUser, originalEntry.id);
    } catch {
      return new Response("Download nicht verfügbar oder kein Zugriff.", { status: 403, headers });
    }
    return new Response(new Uint8Array(archive), { headers: { ...headers, "Content-Type": "application/zip", "Content-Disposition": contentDisposition(filename) } });
  } catch {
    return new Response("Download nicht verfügbar.", { status: 404, headers });
  } finally {
    release();
  }
}
