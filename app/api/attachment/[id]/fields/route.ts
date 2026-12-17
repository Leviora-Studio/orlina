// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, cards } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { absPath } from "@/lib/attachments";
import { readPdfFields } from "@/lib/pdf-edit";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { parseApiId } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

/** Ausfüllbare AcroForm-Felder eines PDF-Anhangs (für das Editor-Seitenpanel). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401, headers });

  const { id } = await params;
  const attId = parseApiId(id);
  if (attId == null) return new Response("Not found", { status: 404, headers });
  // Liest und parst bis zu 25 MB: je Person begrenzt.
  if (!rateLimit(`pdf-fields:${user.id}`, 60, 60_000)) {
    return new Response("Zu viele Anfragen. Bitte kurz warten.", { status: 429, headers: { ...headers, "Retry-After": "60" } });
  }

  const [att] = await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, eq(attachments.id, attId)))
    .limit(1);
  if (!att) return new Response("Not found", { status: 404, headers });

  const [card] = await db
    .select()
    .from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, att.cardId)))
    .limit(1);
  if (!card) return new Response("Not found", { status: 404, headers });

  const board = await getBoardById(card.boardId);
  // Fehlende, gelöschte und fremde Anhänge sind nicht unterscheidbar (keine ID-Aufzählung).
  if (!board || !(await canAccessBoard(user, board))) {
    return new Response("Not found", { status: 404, headers });
  }
  const visible = await getVisibleFieldKeys(board.id);
  if (!isCardAttachmentVisible(att, visible)) {
    return new Response("Not found", { status: 404, headers });
  }

  if (att.mime !== "application/pdf") {
    return NextResponse.json({ fields: [] }, { headers });
  }

  let buf: Buffer;
  try {
    buf = await readFile(absPath(att.path));
  } catch {
    return new Response("Datei fehlt", { status: 404, headers });
  }
  // Wie beim Download: gesiegelte Antrags-PDFs und Bescheide nur unverändert verarbeiten.
  if (!(await verifyStoredApplicationPdf(att.id, buf))) {
    return new Response("Die Datei ist beschädigt oder wurde verändert. Bitte die Administration informieren.", { status: 409, headers });
  }

  let fields;
  try {
    fields = await readPdfFields(buf);
  } catch {
    return new Response("PDF-Formularfelder konnten nicht gelesen werden", {
      status: 422,
      headers,
    });
  }
  return NextResponse.json(
    { fields },
    { headers },
  );
}
