// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { readFile } from "node:fs/promises";
import { getCurrentUser } from "@/lib/auth";
import {
  canAccessInventoryBoard,
  getInventoryBoardById,
} from "@/lib/inventory";
import { getInventoryItemById } from "@/lib/inventory-items";
import { getInventoryAttachmentById } from "@/lib/inventory-attachments";
import { absPath, fileResponseHeaders } from "@/lib/attachments";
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
  const att = await getInventoryAttachmentById(attId);
  if (!att) return new Response("Not found", { status: 404 });

  const item = await getInventoryItemById(att.itemId);
  if (!item) return new Response("Not found", { status: 404 });

  const board = await getInventoryBoardById(item.boardId);
  // Fehlende und fremde Anhänge sind nicht unterscheidbar (keine ID-Aufzählung).
  if (!board || !(await canAccessInventoryBoard(user, board))) {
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
    },
  });
}
