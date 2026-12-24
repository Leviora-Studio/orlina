// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { absPath, contentDisposition } from "@/lib/attachments";
import { INVOICE_XML_MIME, originalInvoiceName } from "./files";

/**
 * Unveränderte Originalrechnung (XML) eines Anhangs. Die Berechtigung prüft die
 * aufrufende Route. Immer als Download, nie im Browser dargestellt: Die Datei
 * stammt von außen.
 */
export async function originalInvoiceResponse(file: { filename: string; originalPath: string | null; originalSha256: string | null }): Promise<Response> {
  if (!file.originalPath) return new Response("Not found", { status: 404 });
  let bytes: Buffer;
  try { bytes = await readFile(absPath(file.originalPath)); } catch { return new Response("Datei fehlt", { status: 404 }); }
  if (createHash("sha256").update(bytes).digest("hex") !== file.originalSha256) return new Response("Die Datei ist beschädigt oder wurde verändert.", { status: 409 });
  return new Response(new Uint8Array(bytes), { headers: {
    "Content-Type": INVOICE_XML_MIME, "Content-Disposition": contentDisposition(originalInvoiceName(file.filename), "attachment"),
    "Content-Length": String(bytes.length), "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer",
  } });
}
