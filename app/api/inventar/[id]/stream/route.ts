// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { parseApiId } from "@/lib/api";
import { getPublicInventoryBoardById } from "@/lib/inventory-public";
import { inventoryChangeSSE } from "@/lib/sse";
import { publicSseQuota, tooManySseAttempts } from "@/lib/sse-public";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live-Stream (SSE) der öffentlichen Inventar-Ansicht (nur freigegebene Boards). */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const boardId = parseApiId(id);
  if (boardId == null) return new Response("Not found", { status: 404 });
  // Kein Kontingent je Board: Ein öffentliches Inventar sehen viele zugleich. Eigenes Budget mit
  // engerer Grenze je IP, damit die tokengebundenen Statusseiten-Streams frei bleiben.
  const quota = publicSseQuota(request, undefined, "public-inventory");
  if (!quota) return tooManySseAttempts();
  const board = await getPublicInventoryBoardById(boardId);
  if (!board) return new Response("Not found", { status: 404 });

  // Wird das Inventar verborgen oder gelöscht, endet der Stream beim nächsten
  // Ereignis bzw. Heartbeat.
  return inventoryChangeSSE(
    request.signal,
    (c) => c.boardId === boardId && c.publicBoard === true,
    async () => !!(await getPublicInventoryBoardById(boardId)),
    quota,
  );
}
