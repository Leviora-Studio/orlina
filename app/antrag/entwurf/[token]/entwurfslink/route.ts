// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { allowFormRequest } from "@/lib/rate-limit";
import { loadDraft, validDraftLocation } from "@/lib/application-portal/drafts";
import { renderDraftLinkPdf } from "@/lib/application-portal/pdf";
import { getReceiptBranding } from "@/lib/receipt-branding";
import { publicBaseUrl } from "@/lib/public-api";
import { publicPdfResponse } from "@/lib/pdf-render/chromium";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** PDF mit dem Entwurfslink zum Abspeichern. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!(await allowFormRequest("application-preview", { limit: 30, windowMs: 60_000 }))) return new Response("Zu viele Anfragen.", { status: 429, headers });
  const draft = await loadDraft(token);
  if (!draft) return new Response("Entwurf nicht gefunden.", { status: 404, headers });
  // Briefkopf eines Standorts nur, solange er für diesen Entwurf wählbar ist (keine
  // Gestaltung deaktivierter oder fremder Standorte über eine beliebig gespeicherte ID).
  const location = await validDraftLocation(draft);
  return publicPdfResponse(async () => {
    const pdf = await renderDraftLinkPdf({ link: `${publicBaseUrl()}/antrag/entwurf/${token}`, expiresAt: draft.expiresAt, branding: await getReceiptBranding(location ? { kind: "location", id: location.id } : undefined) });
    return new Response(Buffer.from(pdf), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="Antragsentwurf-Link.pdf"' } });
  }, headers);
}
