// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { allowFormRequest } from "@/lib/rate-limit";
import { DraftError } from "@/lib/application-portal/drafts";
import { previewDraftPdf, SubmissionError } from "@/lib/application-portal/submission";
import { publicPdfResponse } from "@/lib/pdf-render/chromium";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** Vorschau des Antrags-PDFs (Wasserzeichen „Entwurf“), nur über den Entwurfslink. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await allowFormRequest("application-preview", { limit: 30, windowMs: 60_000 }))) return new Response("Zu viele Anfragen. Bitte kurz warten.", { status: 429, headers });
  return publicPdfResponse(async () => {
    try {
      const pdf = await previewDraftPdf(token);
      return new Response(Buffer.from(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="Finanzantrag-Entwurf.pdf"' } });
    } catch (error) {
      if (error instanceof DraftError || error instanceof SubmissionError) return new Response(error.message, { status: 409, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
      throw error;
    }
  }, headers);
}
