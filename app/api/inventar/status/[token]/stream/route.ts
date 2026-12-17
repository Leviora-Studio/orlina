// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { getLoanByToken } from "@/lib/inventory-loans";
import { isValidStatusToken } from "@/lib/public-status-url";
import { inventoryChangeSSE } from "@/lib/sse";
import { publicSseQuota, tooManySseAttempts } from "@/lib/sse-public";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Live-Stream (SSE) der öffentlichen Anfrage-Statusseite — nur für dieses Token. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!isValidStatusToken(token)) return new Response("Not found", { status: 404 });
  const quota = publicSseQuota(request, `loan:${token}`);
  if (!quota) return tooManySseAttempts();
  const loan = await getLoanByToken(token);
  if (!loan) return new Response("Not found", { status: 404 });

  // Token einmalig beim Abonnieren auflösen; die Änderungsereignisse tragen nur
  // IDs. Gelöschte Vorgänge (auch über Gegenstand/Inventar) beenden den Stream.
  const loanId = loan.id;
  return inventoryChangeSSE(
    request.signal,
    (c) => c.loanId === loanId && c.publicLoan === true,
    async () => (await getLoanByToken(token))?.id === loanId,
    quota,
  );
}
