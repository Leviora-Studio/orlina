// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { NextResponse } from "next/server";
import {
  apiError,
  authApi,
  readApiJson,
  requireWriteScope,
  revalidateApiWrite,
  parseApiId,
  tokenAllowsBoard,
  type ApiContext,
} from "@/lib/api";
import {
  cardWriteSchema,
  deleteCardViaApi,
  deleteCardSchema,
  loadApiCard,
  updateCardViaApi,
} from "@/lib/api-cards";
import { getOfficeMoveRules, canMoveBoardCard, canEditBoard } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import type { Board, Card } from "@/lib/db/schema";
import { serializeApiCardDetail } from "@/lib/api-card-response";
import { TrashError } from "@/lib/trash-error";
import { CardFrozenError } from "@/lib/card-freeze";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Auth + Karte laden + Board-Scope prüfen. Liefert 401/404 oder den Kontext. */
async function resolve(
  req: Request,
  id: string,
): Promise<
  NextResponse | { ctx: ApiContext; board: Board; card: Card }
> {
  const ctx = await authApi(req);
  if (ctx instanceof NextResponse) return ctx;
  const cardId = parseApiId(id);
  if (cardId == null) return apiError(404, "Karte nicht gefunden.");

  const loaded = await loadApiCard(ctx.user, cardId);
  if (!loaded.ok) return apiError(loaded.status, loaded.error);
  if (!tokenAllowsBoard(ctx, loaded.value.board.id))
    return apiError(404, "Karte nicht gefunden.");
  return { ctx, board: loaded.value.board, card: loaded.value.card };
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const r = await resolve(req, id);
  if (r instanceof NextResponse) return r;

  const visible = await getVisibleFieldKeys(r.board.id);
  const detail = await serializeApiCardDetail(r.card.id, visible, r.board.name, r.board.id);
  return detail ? NextResponse.json(detail) : apiError(404, "Karte nicht gefunden.");
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const r = await resolve(req, id);
  if (r instanceof NextResponse) return r;
  const denied = requireWriteScope(r.ctx);
  if (denied) return denied;
  const fullWrite = await canEditBoard(r.ctx.user, r.board);
  if (!fullWrite && !(await getOfficeMoveRules(r.ctx.user, r.board))) return apiError(403, "Nur lesender Board-Zugriff.");
  if (r.board.inventoryBoardId != null) {
    return apiError(
      409,
      "Leihvorgang-Board: Karten werden über das Inventar verwaltet (API nur lesend).",
    );
  }

  const body = await readApiJson(req);
  if (!body.ok) return body.response;
  const parsed = cardWriteSchema.safeParse(body.body);
  if (!parsed.success) {
    return apiError(400, "Ungültige Eingabe.", {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  // Zugangsdaten nach dem Body erneut prüfen; Person und Board prüft updateCardViaApi
  // zusätzlich unter der Kartensperre.
  const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
  if (ctx instanceof NextResponse) return ctx;
  const statusOnly = Object.keys(parsed.data).length === 1 && typeof parsed.data.statusId === "number";
  if (!fullWrite && (!statusOnly || !(await canMoveBoardCard(ctx.user, r.board, r.card, parsed.data.statusId!)))) return apiError(403, "Nur ausdrücklich erlaubte Statuswechsel sind zulässig.");
  const result = await updateCardViaApi(ctx.user, r.board, r.card, parsed.data);
  if (!result.ok) return apiError(result.status, result.error);
  const visible = await getVisibleFieldKeys(r.board.id);
  const detail = await serializeApiCardDetail(result.value.id, visible, undefined, r.board.id);
  return detail ? NextResponse.json(detail) : apiError(404, "Karte nicht gefunden.");
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const r = await resolve(req, id);
  if (r instanceof NextResponse) return r;
  const denied = requireWriteScope(r.ctx);
  if (denied) return denied;
  if (!(await canEditBoard(r.ctx.user, r.board))) return apiError(403, "Nur lesender Board-Zugriff.");
  if (r.board.inventoryBoardId != null) {
    return apiError(
      409,
      "Leihvorgang-Board: Karten werden über das Inventar verwaltet (API nur lesend).",
    );
  }

  const body=await readApiJson(req);
  if(!body.ok)return body.response;
  const parsed=deleteCardSchema.safeParse(body.body);if(!parsed.success)return apiError(400,"Bitte zum Bestätigen LÖSCHEN im Feld confirmation übergeben.");
  // Zugangsdaten nach dem Body erneut prüfen; Person und Board prüft der Papierkorb unter Sperre.
  const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
  if (ctx instanceof NextResponse) return ctx;
  try { await deleteCardViaApi(ctx.user,r.card.id,parsed.data.confirmation,r.board.id); }
  catch (error) {
    if (error instanceof CardFrozenError || error instanceof TrashError) return apiError(409, error.message);
    throw error;
  }
  return NextResponse.json({ ok: true });
}
