// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { MetadataRoute } from "next";

// Web-App-Manifest → /manifest.webmanifest. Next verlinkt es automatisch im
// <head>. Macht Orlina auf Android UND Desktop (Chrome/Edge) installierbar.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Orlina – Gremienmanagement",
    short_name: "Orlina",
    description:
      "Digitales Gremienmanagement – Anträge, Sitzungen, Beschlüsse und Finanzen an einem Ort.",
    // Installierte App startet im internen Bereich; `scope: "/"` hält die ganze
    // App (inkl. Login-Redirect) im App-Fenster.
    start_url: "/intern",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#1D3580",
    lang: "de",
    dir: "ltr",
    orientation: "any",
    // ?v=3: Orlina-Icons unter den bisherigen URLs. Die Versionsangabe zwingt
    // installierte Apps/Chrome, die zuvor gecachten Icons neu zu laden.
    icons: [
      { src: "/icon.svg?v=3", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-192.png?v=3", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png?v=3", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-192-maskable.png?v=3", sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: "/icons/icon-512-maskable.png?v=3", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
