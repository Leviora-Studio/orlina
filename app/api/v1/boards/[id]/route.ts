// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardCardFields, boardStatuses } from "@/lib/db/schema";
import { canAccessBoard, canManageBoard, getBoardById } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import {
  apiError,
  authApi,
  parseApiId,
  serializeBoard,
  serializeStatus,
  tokenAllowsBoard,
} from "@/lib/api";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await authApi(req);
  if (ctx instanceof NextResponse) return ctx;

  const { id } = await params;
  const boardId = parseApiId(id);
  if (boardId == null) return apiError(404, "Board nicht gefunden.");
  const board = await getBoardById(boardId);
  if (
    !board ||
    !tokenAllowsBoard(ctx, board.id) ||
    !(await canAccessBoard(ctx.user, board))
  )
    return apiError(404, "Board nicht gefunden.");

  const statuses = await db
    .select()
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, board.id)))
    .orderBy(asc(boardStatuses.position));

  // Dieselbe Quelle wie für Lesen und Schreiben der Karten (einschließlich des Quittungsbereichs),
  // in der Reihenfolge der Kartenfeld-Einstellungen.
  const visible = await getVisibleFieldKeys(board.id);
  const ordered = await db
    .select({ k: boardCardFields.fieldKey })
    .from(boardCardFields)
    .where(and(eq(boardCardFields.boardId, board.id), eq(boardCardFields.visible, true)))
    .orderBy(asc(boardCardFields.position));
  const fields = [...ordered.map((f) => f.k), ...[...visible].filter((k) => !ordered.some((f) => f.k === k))];

  const canManage = (await canManageBoard(ctx.user, board));
  return NextResponse.json({
    board: await serializeBoard(board, ctx.user),
    statuses: statuses.map((s) => serializeStatus(s, canManage, board.inventoryBoardId == null)),
    visibleFields: fields,
  });
}
