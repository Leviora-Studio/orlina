// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { NextResponse, type NextRequest } from "next/server";
import { configuredCorsOrigins, planCors } from "@/lib/cors";
import { planResolutionHostRedirect } from "@/lib/resolutions/hosts";

/**
 * Optionale CORS-Header für `/api/public/v1` und `/api/v1` (siehe
 * `lib/cors.ts`). Ohne `CORS_ALLOWED_ORIGINS` läuft jede Anfrage unverändert
 * durch.
 *
 * Für öffentliche Seiten: optionale Domain des Beschlussregisters
 * (`RESOLUTIONS_BASE_URL`, siehe `lib/resolutions/hosts.ts`). Ohne Wert keine
 * Umleitung.
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (!pathname.startsWith("/api/")) {
    // Nur Seitenaufrufe umleiten; Server Actions (POST) laufen unverändert.
    if (req.method !== "GET" && req.method !== "HEAD") return NextResponse.next();
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    const target = planResolutionHostRedirect(host, pathname, search);
    // Location direkt setzen: NextResponse.redirect normalisiert „localhost“-Ziele auf den
    // Host der Anfrage (lokale Tests mit *.localhost würden sonst im Kreis umleiten).
    // Status-/Entwurfslinks tragen geheime Tokens im Pfad: die Umleitung nie zwischenspeichern
    // und keinen Referrer weitergeben (wie die Statusseiten selbst).
    return target
      ? new NextResponse(null, { status: 307, headers: { Location: target, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } })
      : NextResponse.next();
  }
  const plan = planCors({
    method: req.method,
    pathname,
    headers: req.headers,
    allowed: configuredCorsOrigins(),
  });
  if (plan.kind === "preflight") {
    return new NextResponse(null, { status: 204, headers: plan.headers });
  }
  const res = NextResponse.next();
  if (plan.kind === "annotate") {
    for (const [key, value] of Object.entries(plan.headers)) {
      res.headers.set(key, value);
    }
  }
  return res;
}

export const config = {
  matcher: [
    "/api/public/v1/:path*",
    "/api/v1/:path*",
    "/",
    "/antrag/:path*",
    "/status/:path*",
    "/feedback/:path*",
    "/inventar/:path*",
    "/antragssiegel/:path*",
    "/beschlussregister/:path*",
  ],
  // Node statt Edge: CORS_ALLOWED_ORIGINS und RESOLUTIONS_BASE_URL werden zur
  // Laufzeit aus der Umgebung des Containers gelesen und nicht beim Build eingebacken.
  runtime: "nodejs",
};
