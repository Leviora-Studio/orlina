// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cards } from "@/lib/db/schema";
import { dbErrorWithoutParams } from "@/lib/db-errors";
import { isValidStatusToken } from "@/lib/public-status-url";
import { cardChangeSSE } from "@/lib/sse";
import { publicSseQuota, tooManySseAttempts } from "@/lib/sse-public";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Karte zu einem Token, für die ein öffentlicher Stream laufen darf — oder
 * null (unbekannt, im Papierkorb bzw. Board im Papierkorb, Leih-Tracking-Karte).
 */
async function streamCardId(token: string): Promise<number | null> {
  if (!isValidStatusToken(token)) return null;
  // Atomarer Einzel-Join (kein 2-Query-Race mit Leih-Boards beim Papierkorb):
  // Bedient BEIDE öffentlichen Kartenseiten (Antrag und Feedback) und schließt
  // Leih-Tracking-Karten (inventoryBoardId IS NOT NULL) direkt in derselben Abfrage aus.
  try {
    const [card] = await db
      .select({ id: cards.id })
      .from(cards)
      .innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId)))
      .where(trashAnd(activeRows.cards, eq(cards.token, token), isNull(boards.inventoryBoardId)))
      .limit(1);
    return card?.id ?? null;
  } catch (e) {
    // Wie in allen übrigen Token-Loadern: Drizzle-Fehlertexte enthalten die
    // Query-PARAMETER — hier den geheimen Status-Token, den Next beim
    // unbehandelten Fehler mitloggen würde. Param-frei weiterwerfen.
    throw dbErrorWithoutParams(e, "status-stream");
  }
}

/** Live-Stream (SSE) für die öffentliche Statusseite — nur für genau dieses Token. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  // Format und Versuchslimit vor jeder Datenbankabfrage.
  if (!isValidStatusToken(token)) return new Response("Not found", { status: 404 });
  const quota = publicSseQuota(request, `status:${token}`);
  if (!quota) return tooManySseAttempts();
  const cardId = await streamCardId(token);
  if (cardId == null) return new Response("Not found", { status: 404 });

  // Token einmalig beim Abonnieren auflösen; die Änderungsereignisse tragen nur
  // IDs. Bei jeder Nachricht und jedem Heartbeat erneut prüfen: Papierkorb oder
  // Löschen beenden den Stream.
  return cardChangeSSE(
    request.signal,
    (c) => c.cardId === cardId && c.publicCard === true,
    async () => (await streamCardId(token)) === cardId,
    quota,
  );
}
