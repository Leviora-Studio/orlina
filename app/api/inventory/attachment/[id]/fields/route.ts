// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  canAccessInventoryBoard,
  getInventoryBoardById,
} from "@/lib/inventory";
import { getInventoryItemById } from "@/lib/inventory-items";
import { getInventoryAttachmentById } from "@/lib/inventory-attachments";
import { absPath } from "@/lib/attachments";
import { readPdfFields } from "@/lib/pdf-edit";
import { parseApiId } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const headers = { "Cache-Control": "private, no-store" };

/** Ausfüllbare AcroForm-Felder eines Inventar-PDF-Anhangs (Editor-Seitenpanel). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401, headers });

  const attId = parseApiId((await params).id);
  if (attId == null) return new Response("Not found", { status: 404, headers });
  // Liest und parst bis zu 25 MB: je Person begrenzt.
  if (!rateLimit(`pdf-fields:${user.id}`, 60, 60_000)) {
    return new Response("Zu viele Anfragen. Bitte kurz warten.", { status: 429, headers: { ...headers, "Retry-After": "60" } });
  }
  const att = await getInventoryAttachmentById(attId);
  if (!att) return new Response("Not found", { status: 404, headers });

  const item = await getInventoryItemById(att.itemId);
  if (!item) return new Response("Not found", { status: 404, headers });
  const board = await getInventoryBoardById(item.boardId);
  // Fehlende und fremde Anhänge sind nicht unterscheidbar (keine ID-Aufzählung).
  if (!board || !(await canAccessInventoryBoard(user, board))) {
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

  let fields;
  try {
    fields = await readPdfFields(buf);
  } catch {
    return new Response("PDF-Formularfelder konnten nicht gelesen werden", { status: 422, headers });
  }
  return NextResponse.json({ fields }, { headers });
}
