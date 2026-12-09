// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
//
// Bettet die selbst gehosteten IBM-Plex-Schriften (SIL OFL 1.1, app/fonts/)
// als Base64-@font-face-Regeln für die serverseitige PDF-Erzeugung ein.
// Die PDF-Templates laufen ohne Netzwerk und ohne Dateizugriff zur Laufzeit.
// Aufruf: node scripts/generate-pdf-fonts.mjs
import { readFileSync, writeFileSync } from "node:fs";

const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT = "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
const faces = [
  ["IBM Plex Sans", "sans", 400, "normal"],
  ["IBM Plex Sans", "sans", 400, "italic"],
  ["IBM Plex Sans", "sans", 500, "normal"],
  ["IBM Plex Sans", "sans", 600, "normal"],
  ["IBM Plex Sans", "sans", 700, "normal"],
];
let css = "";
let template = "";
for (const [family, kind, weight, style] of faces) {
  for (const [subset, range] of [["latin", LATIN], ["latin-ext", LATIN_EXT]]) {
    const file = `app/fonts/ibm-plex-${kind}-${subset}-${weight}-${style}.woff2`;
    const data = readFileSync(file).toString("base64");
    const rule = `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:block;src:url(data:font/woff2;base64,${data}) format("woff2");unicode-range:${range};}`;
    css += rule;
    // Kopf-/Fußzeilen (eigener Chromium-Kontext je Seite): nur Plex Sans Regular.
    if (kind === "sans" && weight === 400 && style === "normal") template += rule;
  }
}
writeFileSync(
  "lib/pdf-render/fonts.generated.ts",
  `// SPDX-License-Identifier: AGPL-3.0-only\n// Copyright (C) 2026 Leviora Studio\n// Generiert durch scripts/generate-pdf-fonts.mjs — nicht von Hand bearbeiten.\n// Enthält IBM Plex Sans (SIL Open Font License 1.1, siehe app/fonts/OFL.txt).\nexport const PDF_FONT_FACES = ${JSON.stringify(css)};\nexport const PDF_TEMPLATE_FONT_FACES = ${JSON.stringify(template)};\n`,
);
console.log(`lib/pdf-render/fonts.generated.ts: ${(css.length / 1024).toFixed(0)} KiB`);
