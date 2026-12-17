// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards, attachments } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { absPath, fileResponseHeaders } from "@/lib/attachments";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { parseApiId } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const attId = parseApiId(id);
  if (attId == null) return new Response("Not found", { status: 404 });
  const [att] = await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, eq(attachments.id, attId)))
    .limit(1);
  if (!att) return new Response("Not found", { status: 404 });

  const [card] = await db
    .select()
    .from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, att.cardId)))
    .limit(1);
  if (!card) return new Response("Not found", { status: 404 });

  const board = await getBoardById(card.boardId);
  // Fehlende, gelöschte und fremde Anhänge sind nicht unterscheidbar (keine ID-Aufzählung).
  if (!board || !(await canAccessBoard(user, board))) {
    return new Response("Not found", { status: 404 });
  }
  const visible = await getVisibleFieldKeys(board.id);
  if (!isCardAttachmentVisible(att, visible)) {
    return new Response("Not found", { status: 404 });
  }

  let buf: Buffer;
  try {
    buf = await readFile(absPath(att.path));
  } catch {
    return new Response("Datei fehlt", { status: 404 });
  }
  // Antragsportal: gesiegelte Antrags-PDFs und Bescheide gegen ihre Prüfsumme prüfen.
  if (!(await verifyStoredApplicationPdf(att.id, buf))) return new Response("Die Datei ist beschädigt oder wurde verändert. Bitte die Administration informieren.", { status: 409 });

  return new Response(new Uint8Array(buf), {
    headers: {
      ...fileResponseHeaders(att.mime, att.filename),
      "Content-Length": String(buf.length),
      "X-Content-Type-Options": "nosniff",
      // Interne Anhänge (inkl. Studierendenausweis) nie in Browser-/Proxy-Caches.
      "Cache-Control": "private, no-store",
    },
  });
}
