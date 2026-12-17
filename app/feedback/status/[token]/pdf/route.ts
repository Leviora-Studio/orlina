// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { getFeedbackReceiptBranding } from "@/lib/receipt-branding";
import { publicBaseUrl } from "@/lib/public-api";
import { buildFeedbackConfirmationPdf } from "@/lib/pdf";
import { getFeedbackByToken } from "@/lib/public-feedback-submission";
import { allowFormRequest } from "@/lib/rate-limit";
import { publicPdfResponse } from "@/lib/pdf-render/chromium";
import { isValidStatusToken } from "@/lib/public-status-url";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Eingangsbestätigung eines Feedbacks. Nutzt ausschließlich die unveränderlichen
 * Snapshot-Daten aus `feedback_submissions` — spätere interne Änderungen an der
 * Karte verändern die bereits ausgestellte Bestätigung also nicht.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!isValidStatusToken(token)) {
    return new Response("Not found", {
      status: 404,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  // PDF-Erzeugung kostet CPU (der Feedbacktext darf 10.000 Zeichen inkl.
  // Umbrüchen haben) — gleicher Zügel wie die übrigen öffentlichen Einstiege.
  if (!(await allowFormRequest("status-pdf"))) {
    return new Response("Zu viele Anfragen. Bitte später erneut versuchen.", {
      status: 429,
      headers: { "Retry-After": "60", "Cache-Control": "private, no-store" },
    });
  }
  const fb = await getFeedbackByToken(token);
  // Kein Feedback zu diesem Token (oder ein Antrags-Token) → 404.
  if (!fb) return new Response("Not found", { status: 404 });

  return publicPdfResponse(async () => {
  const pdf = await buildFeedbackConfirmationPdf({
    areaName: fb.areaName,
    submitterName: fb.submitterName,
    feedbackText: fb.feedbackText,
    eingang: fb.createdAt,
    branding: await getFeedbackReceiptBranding(fb.cardId),
    statusLink: `${publicBaseUrl()}/feedback/status/${token}`,
    number: fb.number,
  });

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="feedback-eingangsbestaetigung.pdf"`,
      // Enthält Name und Feedbacktext — nicht in Caches ablegen.
      "Cache-Control": "private, no-store",
    },
  });
  });
}
