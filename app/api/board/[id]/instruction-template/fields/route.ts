// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { boardInstructionForms } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth";
import { canEditBoard, canManageBoard, getBoardById } from "@/lib/authz";
import { absPath } from "@/lib/attachments";
import { readPdfFields } from "@/lib/pdf-edit";
import { parseApiId } from "@/lib/api";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const boardId = parseApiId(id);
  if (boardId == null) return new Response("Not found", { status: 404 });
  if (!rateLimit(`pdf-fields:${user.id}`, 60, 60_000)) return new Response("Zu viele Anfragen. Bitte kurz warten.", { status: 429, headers: { "Retry-After": "60" } });
  const board = await getBoardById(boardId);
  // Die Vorlage gehört zum Schreibablauf „Neue Anweisung erstellen“ bzw. zu den Einstellungen:
  // Lesende sehen sie nicht. Fehlende und fremde Boards sind nicht unterscheidbar.
  if (!board) return new Response("Not found", { status: 404 });

  const [config] = await db
    .select()
    .from(boardInstructionForms)
    .where(eq(boardInstructionForms.boardId, boardId))
    .limit(1);
  const manager = await canManageBoard(user, board);
  if (!config || !(manager || (config.enabled && (await canEditBoard(user, board))))) {
    return new Response("Not found", { status: 404 });
  }

  let pdf: Buffer;
  try {
    pdf = await readFile(absPath(config.path));
  } catch {
    return new Response("Datei fehlt", { status: 404 });
  }

  try {
    return NextResponse.json(
      { fields: await readPdfFields(pdf) },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return new Response("PDF-Formularfelder konnten nicht gelesen werden", {
      status: 422,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
