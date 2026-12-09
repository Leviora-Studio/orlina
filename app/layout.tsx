// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppLiveRefresh } from "@/components/AppLiveRefresh";
import { ServiceWorkerRegister } from "@/components/ServiceWorkerRegister";
import { Toaster } from "@/components/ui/Toaster";

const DESCRIPTION = "Digitales Gremienmanagement – Anträge, Sitzungen, Beschlüsse und Finanzen an einem Ort.";

/** Absolute Basis für Vorschaubilder (OpenGraph); ohne gültige Umgebung bleiben sie relativ. */
function siteOrigin(): URL | undefined {
  const raw = process.env.PUBLIC_BASE_URL || process.env.APP_BASE_URL;
  if (!raw) return undefined;
  try {
    return new URL(new URL(raw).origin);
  } catch {
    return undefined;
  }
}

// Die Icon-Dateien liegen nach Next.js-Dateikonvention in app/ (favicon.ico, icon.svg,
// apple-icon.png). Sobald `icons` hier gesetzt ist, verlinkt Next.js nur noch favicon.ico
// selbst; SVG- und Apple-Icon stehen deshalb ausdrücklich in der Liste. Next.js liefert sie
// ein Jahr unveränderlich aus: Bei neuen Icon-Dateien `?v=` erhöhen (auch in app/manifest.ts).
export function generateMetadata(): Metadata {
  return {
    metadataBase: siteOrigin(),
    title: "Orlina",
    description: DESCRIPTION,
    applicationName: "Orlina",
    // Standalone-Verhalten auf iOS (Android nutzt das Web-App-Manifest).
    appleWebApp: { capable: true, statusBarStyle: "default", title: "Orlina" },
    icons: {
      icon: [{ url: "/icon.svg?v=3", type: "image/svg+xml" }],
      apple: [{ url: "/apple-icon.png?v=3", sizes: "180x180", type: "image/png" }],
      other: [{ rel: "mask-icon", url: "/safari-pinned-tab.svg", color: "#1D3580" }],
    },
    openGraph: {
      type: "website",
      siteName: "Orlina",
      title: "Orlina – Gremienmanagement",
      description: DESCRIPTION,
      locale: "de_DE",
      images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Orlina – Gremienmanagement" }],
    },
    twitter: { card: "summary_large_image", title: "Orlina – Gremienmanagement", description: DESCRIPTION, images: ["/og-image.png"] },
    other: { "msapplication-TileColor": "#FFFFFF", "msapplication-TileImage": "/mstile-150x150.png" },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFFFFF" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1730" },
  ],
  width: "device-width",
  initialScale: 1,
  // Zoom auf Touch-Geräten komplett sperren: verhindert den iOS-Auto-Zoom beim
  // Fokussieren von Feldern UND manuelles Pinch-Zoom — damit niemand die untere
  // Tab-Navigation der installierten App wegzoomen kann. In der Standalone-PWA
  // wird das respektiert. Desktop-Browser-Zoom (Strg +/−) bleibt unberührt.
  maximumScale: 1,
  userScalable: false,
  // Bildschirmtastatur verkleinert nur den SICHTBAREN Viewport, nicht das
  // Layout. So bleibt `window.innerHeight` konstant (die VisualViewport-
  // Erkennung in BottomNav greift damit auch auf Android zuverlässig) und die
  // feste Tab-Leiste wird nicht über die Tastatur nach oben geschoben.
  interactiveWidget: "resizes-visual",
  // Damit env(safe-area-inset-*) auf Geräten mit Notch/Home-Indikator greift
  // (untere Tab-Leiste). Auf Desktop ohne Wirkung.
  viewportFit: "cover",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="de">
      <body>
        {children}
        <AppLiveRefresh />
        <ServiceWorkerRegister />
        <Toaster />
      </body>
    </html>
  );
}
