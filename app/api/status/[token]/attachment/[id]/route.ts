// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards, attachments } from "@/lib/db/schema";
import { absPath, fileResponseHeaders } from "@/lib/attachments";
import { isPublicStatusAttachment, resolveApplicationCardId } from "@/lib/public-status";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";
import { parseApiId } from "@/lib/api";
import { isValidStatusToken } from "@/lib/public-status-url";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { rateLimit, requestClientKey } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";


/**
 * Öffentlicher Datei-Abruf über den Status-Token.
 * Liefert nur Anhänge, die (a) zum Antrag mit diesem Token gehören und
 * (b) ein öffentlich sichtbarer Typ sind (kein Studierendenausweis).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string; id: string }> },
) {
  const { token, id } = await params;
  const attId = parseApiId(id);
  // Format vor jeder DB-/Dateiarbeit prüfen; liest bis zu 25 MB und hasht sie.
  if (attId == null || !isValidStatusToken(token)) return new Response("Not found", { status: 404 });
  if (!rateLimit(requestClientKey("status-attachment", request), 120, 60_000)) {
    return new Response("Zu viele Anfragen.", {
      status: 429,
      headers: { "Retry-After": "60", "Cache-Control": "private, no-store" },
    });
  }

  const [row] = await db
    .select({ att: attachments, cardToken: cards.token, boardId: cards.boardId, lockedAt: cards.lockedAt })
    .from(attachments)
    .innerJoin(cards, trashAnd(activeRows.cards, eq(cards.id, attachments.cardId)))
    .where(trashAnd(activeRows.attachments, eq(attachments.id, attId)))
    .limit(1);

  // Antragsportal: frühere Fassungen sind öffentlich, der Antragsbescheid erst nach der Kartensperre.
  const portalVisible = row?.att.kind === "previous_version" || (row?.att.kind === "decision" && row.lockedAt != null);
  if (!row || row.cardToken !== token || (!isPublicStatusAttachment(row.att) && !portalVisible)) {
    return new Response("Not found", { status: 404 });
  }
  // Feedback-Tokens gehören NICHT hierher: Eine Feedback-Karte ist eine ganz
  // normale Karte, an die intern Dateien gehängt werden können — die
  // öffentliche Feedback-Fläche ist aber als reiner Text spezifiziert.
  if ((await resolveApplicationCardId(token)) == null) {
    return new Response("Not found", { status: 404 });
  }
  // Am Board ausgeblendete Dateibereiche (z. B. Anlage A, Dateien (PDF), Quittungen; Bescheid und
  // frühere Fassungen folgen dem Finanzantrag) sind auch über den Status-Link nicht abrufbar.
  if (!isCardAttachmentVisible(row.att, await getVisibleFieldKeys(row.boardId))) {
    return new Response("Not found", { status: 404 });
  }

  let buf: Buffer;
  try {
    buf = await readFile(absPath(row.att.path));
  } catch {
    return new Response("Datei fehlt", { status: 404 });
  }
  // Gesiegelte Antrags-PDFs werden vor der Auslieferung gegen die gespeicherte Prüfsumme geprüft.
  if (!(await verifyStoredApplicationPdf(row.att.id, buf))) return new Response("Die Datei ist beschädigt oder wurde verändert.", { status: 409 });

  return new Response(new Uint8Array(buf), {
    headers: {
      // Inline nur PDF/PNG/JPEG, alles andere als Download (gemeinsame Regel aller Dateirouten).
      ...fileResponseHeaders(row.att.mime, row.att.filename),
      "Content-Length": String(buf.length),
      "X-Content-Type-Options": "nosniff",
      // Token-gebundene Datei nie in Browser-/Proxy-Caches ablegen.
      "Cache-Control": "private, no-store",
    },
  });
}
