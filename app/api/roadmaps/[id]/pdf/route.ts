// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { getCurrentUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { RoadmapError } from "@/lib/roadmaps/access";
import { buildRoadmapPdf, isRoadmapPdfContent } from "@/lib/roadmaps/pdf";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" };

/** Sitzungsgebundener PDF-Export eines Vorhabens; Lesezugriff genügt. `inhalt`: alles, ziele oder zeitstrahl. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401, headers });
  const id = parseApiId((await params).id);
  if (!id) return new Response("Not found", { status: 404, headers });
  const content = new URL(request.url).searchParams.get("inhalt") ?? "alles";
  if (!isRoadmapPdfContent(content)) return new Response("Ungültige Auswahl", { status: 400, headers });
  try {
    const { name, bytes } = await buildRoadmapPdf(user, id, content);
    const filename = `Vorhaben ${name.replace(/[\\/:*?"<>|]/g, "-")}.pdf`;
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="Vorhaben-${id}.pdf"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()]/g, escape)}` } });
  } catch (error) {
    if (error instanceof RoadmapError) return new Response("Nicht verfügbar", { status: 404, headers });
    throw error;
  }
}
