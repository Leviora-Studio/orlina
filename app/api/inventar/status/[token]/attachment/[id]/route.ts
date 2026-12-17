// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { readFile } from "node:fs/promises";
import { getLoanByToken } from "@/lib/inventory-loans";
import { getInventoryAttachmentById } from "@/lib/inventory-attachments";
import {
  PUBLIC_LOAN_ATTACHMENT_KINDS,
  type InventoryAttachmentKind,
} from "@/lib/inventory-attachment-kinds";
import { absPath, fileResponseHeaders } from "@/lib/attachments";
import { parseApiId } from "@/lib/api";
import { isValidStatusToken } from "@/lib/public-status-url";
import { rateLimit, requestClientKey } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Öffentlich (per Token): nur Dateien, die an GENAU diesen Entleihvorgang
// gebunden sind UND auf der Whitelist stehen (Leihantrag/Leihvertrag) — nie
// interne Belege und insbesondere NIE der Studierendenausweis (`student_card`).
// Whitelist statt Blacklist: neue Anhangsarten sind damit per Default privat.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const { token, id } = await params;
  const attId = parseApiId(id);
  // Format vor jeder DB-/Dateiarbeit prüfen und wie der Antrags-Download begrenzen.
  if (attId == null || !isValidStatusToken(token)) return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  if (!rateLimit(requestClientKey("inventory-status-attachment", request), 120, 60_000)) {
    return new Response("Zu viele Anfragen.", { status: 429, headers: { "Retry-After": "60", "Cache-Control": "private, no-store" } });
  }
  const loan = await getLoanByToken(token);
  // Abgelehnte oder zurückgezogene Vorgänge zeigen öffentlich keinen Vertragsbereich mehr.
  if (!loan || loan.status === "rejected" || loan.status === "withdrawn") {
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }

  const att = await getInventoryAttachmentById(attId);
  if (
    !att ||
    att.loanId !== loan.id ||
    !PUBLIC_LOAN_ATTACHMENT_KINDS.includes(att.kind as InventoryAttachmentKind)
  ) {
    return new Response("Not found", { status: 404 });
  }

  let buf: Buffer;
  try {
    buf = await readFile(absPath(att.path));
  } catch {
    return new Response("Datei fehlt", { status: 404 });
  }

  return new Response(new Uint8Array(buf), {
    headers: {
      ...fileResponseHeaders(att.mime, att.filename),
      "Content-Length": String(buf.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
