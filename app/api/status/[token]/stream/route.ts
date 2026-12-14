// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { dbErrorWithoutParams } from "@/lib/db-errors";
import { isPublicCardStreamToken } from "@/lib/public-status";
import { cardChangeSSE } from "@/lib/sse";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live-Stream (SSE) für die öffentliche Statusseite — nur für genau dieses Token. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  let card: { id: number } | undefined;
  try {
    [card] = await db
      .select({ id: cards.id })
      .from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.token, token)))
      .limit(1);
  } catch (e) {
    // Wie in allen übrigen Token-Loadern: Drizzle-Fehlertexte enthalten die
    // Query-PARAMETER — hier den geheimen Status-Token, den Next beim
    // unbehandelten Fehler mitloggen würde. Param-frei weiterwerfen.
    throw dbErrorWithoutParams(e, "status-stream");
  }
  if (!card) return new Response("Not found", { status: 404 });
  // Bedient BEIDE öffentlichen Kartenseiten (Antrag und Feedback) — Feedback
  // darf hier also NICHT mitgesperrt werden. Leih-Tracking-Karten schon: Für
  // sie gibt es keine öffentliche Kartenseite mehr, ein Änderungs-Ticker wäre
  // nur ein Restsignal auf einen Vorgang mit eigenem Status-Weg.
  if (!(await isPublicCardStreamToken(token))) {
    return new Response("Not found", { status: 404 });
  }

  // Token einmalig beim Abonnieren auflösen; die Änderungsereignisse tragen nur IDs.
  const cardId = card.id;
  return cardChangeSSE(request.signal, (c) => c.cardId === cardId);
}
