// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Gemeinsames „Orlina-Dokument“ (DESIGN.md §9): Tokens, Druck-CSS, Kopf- und
 * Fußzeilen sowie Bausteine für alle serverseitig erzeugten PDFs. Helle,
 * druckoptimierte Gestaltung mit IBM Plex; Akzentfarbe ausschließlich
 * Orlina-Blau. Alle Nutzerdaten laufen durch `esc()`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PDF_FONT_FACES, PDF_TEMPLATE_FONT_FACES } from "./fonts.generated";

/**
 * Dokumentfarben = App-Tokens (tailwind.config.ts, app/globals.css): warme Tinte,
 * leicht warme Steinlinien, Papierflächen und Royal Cobalt als einzige
 * Akzentfarbe. Weißes Papier bleibt der Seitenhintergrund.
 */
export const PDF_COLORS = {
  ink: "#171411", // --text-primary
  secondary: "#4a4742", // --text-secondary
  muted: "#64615b", // --text-muted
  strong: "#c6c2bb", // --border-strong
  rule: "#d9d6d0", // --border-default
  hairline: "#e6e4df", // --border-subtle
  fill: "#f9f9f7", // --bg-surface-hover
  paper: "#f6f6f3", // --bg-app
  head: "#f1f0ec", // Tabellenkopf wie bg-sunken/60 in der App, druckfest
  sunken: "#eeede9", // --bg-sunken
  navy: "#0e1a30", // --chrome-bg (Navigationsleiste)
  brand: "#204ec4", // brand-600 / --action-primary
  brandLight: "#dbe8fe", // brand-100
  brandWash: "#eef4ff", // brand-50
  brandInk: "#162f7a", // brand-800
  danger: "#c8322b", // danger-600
  dangerWash: "#fef3f2",
  dangerRule: "#fccac7",
  dangerInk: "#87201b",
  warning: "#c26f0a", // warning-600
  warningWash: "#fef9ec",
  warningRule: "#fadc95",
  warningInk: "#7e430f",
  success: "#0e7c56", // success-600
  successWash: "#edf8f3",
  successRule: "#a8e0c7",
  successInk: "#0b4f38",
} as const;

/** HTML-escaping for text and attribute values. */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Escaped text with preserved line breaks. */
export function escLines(value: unknown): string {
  return esc(value).replace(/\r\n?/g, "\n").replace(/\n/g, "<br>");
}

/** Only http(s) and mailto/tel links are rendered as anchors. */
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

let logoCache: string | null | undefined;
/** Orlina-Signet als data:-URL (public/brand/orlina-mark.svg); fehlt die Datei, entfällt das Logo. */
export function appLogoDataUrl(): string | null {
  if (logoCache !== undefined) return logoCache;
  try {
    logoCache = `data:image/svg+xml;base64,${readFileSync(join(process.cwd(), "public", "brand", "orlina-mark.svg")).toString("base64")}`;
  } catch {
    logoCache = null;
  }
  return logoCache;
}

/** Nur echte Base64-Bild-data:-URLs gelangen in `src`-Attribute der Templates. */
export function safeImageDataUrl(value: string | null | undefined): string | null {
  return value && /^data:image\/(?:png|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) ? value : null;
}

export function pngDataUrl(base64Png: string | null | undefined): string | null {
  return base64Png ? safeImageDataUrl(`data:image/png;base64,${base64Png}`) : null;
}

const BASE_CSS = `
${PDF_FONT_FACES}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:"IBM Plex Sans",Helvetica,Arial,sans-serif;font-size:9.5pt;line-height:1.47;color:${PDF_COLORS.ink};font-kerning:normal;font-variant-ligatures:common-ligatures;text-rendering:geometricPrecision;hyphens:manual;overflow-wrap:break-word}
h1,h2,h3,h4,p,ul,ol,dl,figure{margin:0}
h1{font-size:20pt;line-height:1.25;font-weight:700;letter-spacing:-.022em}
h2{font-size:12.5pt;line-height:1.38;font-weight:700;letter-spacing:-.012em}
h3{font-size:10.5pt;line-height:1.4;font-weight:600;letter-spacing:-.005em}
a{color:${PDF_COLORS.brand};text-decoration:underline;text-decoration-thickness:.5pt;text-underline-offset:1.5pt}
.mono{font-variant-numeric:tabular-nums;letter-spacing:.01em}
.num{font-variant-numeric:tabular-nums;white-space:nowrap}
.muted{color:${PDF_COLORS.muted}}
.secondary{color:${PDF_COLORS.secondary}}
.small{font-size:8pt}
.label{font-size:7.5pt;line-height:1.35;font-weight:500;color:${PDF_COLORS.muted}}
.lede{font-size:10.5pt;color:${PDF_COLORS.secondary}}
/* Kleine Großbuchstaben-Überschrift (Auswahl-, Inhalts- und Listenköpfe) */
.eyebrow{font-size:7pt;line-height:1.35;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${PDF_COLORS.secondary}}
.stack>*+*{margin-top:8pt}
.page-break{break-before:page}
.avoid{break-inside:avoid}
.keep{break-after:avoid}
.section-title{display:flex;align-items:baseline;justify-content:space-between;gap:12pt;padding-bottom:5pt;margin:20pt 0 9pt;border-bottom:.75pt solid ${PDF_COLORS.strong};break-after:avoid}
.section-title .meta{font-size:8pt;font-weight:400;color:${PDF_COLORS.muted}}
/* Faktenraster: Label-Spalte + Wert, Haarlinien zwischen Zeilen */
.facts{display:grid;grid-template-columns:34mm 1fr;border-top:.5pt solid ${PDF_COLORS.hairline}}
.facts>div{display:contents}
.facts dt,.facts dd{padding:5pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline};margin:0}
.facts dt{font-size:7.5pt;font-weight:500;color:${PDF_COLORS.muted};padding-right:10pt;padding-top:6.5pt}
.facts dd{font-size:10pt}
.factgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:0;border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;overflow:hidden}
.factgrid>div{padding:9pt 11pt;background:${PDF_COLORS.paper};border-right:.5pt solid ${PDF_COLORS.hairline};border-bottom:.5pt solid ${PDF_COLORS.hairline}}
.factgrid>div:nth-child(2n){border-right:0}
.factgrid .value{font-size:15pt;font-weight:700;letter-spacing:-.015em;font-variant-numeric:tabular-nums;margin-top:2pt}
/* Hinweisboxen */
.callout{border:.5pt solid ${PDF_COLORS.hairline};background:${PDF_COLORS.paper};border-radius:6pt;padding:8pt 11pt;font-size:8.5pt;color:${PDF_COLORS.secondary};break-inside:avoid}
.callout.info{border-color:${PDF_COLORS.brandLight};background:${PDF_COLORS.brandWash};color:${PDF_COLORS.brandInk}}
.callout.warning{border-color:${PDF_COLORS.warningRule};background:${PDF_COLORS.warningWash};color:${PDF_COLORS.warningInk}}
.callout.danger{border-color:${PDF_COLORS.dangerRule};background:${PDF_COLORS.dangerWash};color:${PDF_COLORS.dangerInk}}
.callout.success{border-color:${PDF_COLORS.successRule};background:${PDF_COLORS.successWash};color:${PDF_COLORS.successInk}}
.callout strong{font-weight:600}
/* Karte und Status-Chip wie in der App (rounded-xl, border-subtle; Pill-Badges) */
.card{border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;padding:10pt 12pt;background:#fff;break-inside:avoid}
.card.paper{background:${PDF_COLORS.paper}}
.chip{display:inline-block;padding:1pt 6pt;border-radius:99pt;border:.5pt solid ${PDF_COLORS.rule};background:${PDF_COLORS.paper};font-size:7.5pt;line-height:1.4;font-weight:500;color:${PDF_COLORS.secondary};white-space:nowrap}
.chip.info{border-color:${PDF_COLORS.brandLight};background:${PDF_COLORS.brandWash};color:${PDF_COLORS.brandInk}}
.chip.success{border-color:${PDF_COLORS.successRule};background:${PDF_COLORS.successWash};color:${PDF_COLORS.successInk}}
.chip.warning{border-color:${PDF_COLORS.warningRule};background:${PDF_COLORS.warningWash};color:${PDF_COLORS.warningInk}}
.chip.danger{border-color:${PDF_COLORS.dangerRule};background:${PDF_COLORS.dangerWash};color:${PDF_COLORS.danger}}
/* Briefkopf der Briefdokumente (Empfangsbestätigung, Antragsportal): Organisation + Logo, Titelzeile mit Infoblock rechts */
.letterhead{display:flex;justify-content:space-between;align-items:center;gap:24pt;padding-bottom:10pt;border-bottom:.5pt solid ${PDF_COLORS.rule}}
.letterhead .org{font-size:13pt;font-weight:700;letter-spacing:-.015em;line-height:1.3;max-width:120mm}
.letterhead img{max-width:39mm;max-height:18mm;object-fit:contain}
.doc-top{display:grid;grid-template-columns:1fr 64mm;gap:18pt;align-items:start;margin-top:20pt}
.infoblock{margin:0;padding:8pt 11pt}
.infoblock dt{font-size:7.5pt;font-weight:500;color:${PDF_COLORS.muted};margin-top:6pt}
.infoblock dt:first-child{margin-top:0}
.infoblock dd{margin:1pt 0 0;font-size:9.5pt}
.infoblock .chip{background:#fff;margin-top:1pt}
/* Tabellen */
table.data{width:100%;border-collapse:collapse;font-size:8.5pt;line-height:1.4}
table.data thead{display:table-header-group}
table.data th{background:${PDF_COLORS.head};color:${PDF_COLORS.secondary};font-size:7.5pt;font-weight:500;text-align:left;padding:5.5pt 6pt;vertical-align:bottom;border-bottom:.5pt solid ${PDF_COLORS.rule}}
table.data td{padding:4.5pt 6pt;border-bottom:.5pt solid ${PDF_COLORS.hairline};vertical-align:top}
table.data tr{break-inside:avoid}
table.data .right{text-align:right}
table.data tr.top td{font-weight:600;background:${PDF_COLORS.fill}}
table.data tr.sub td:first-child{padding-left:18pt}
table.data tr.section td{font-size:9.5pt;font-weight:700;letter-spacing:-.005em;padding-top:12pt;border-bottom:.75pt solid ${PDF_COLORS.strong}}
table.data tr.total td{font-weight:600;border-top:1pt solid ${PDF_COLORS.ink};border-bottom:2.5pt double ${PDF_COLORS.ink}}
table.data td.neg{color:${PDF_COLORS.danger}}
table.data tr.detail td{padding-top:0;color:${PDF_COLORS.secondary};font-size:8pt}
/* Balkendiagramme */
.bars{display:grid;grid-template-columns:40% 1fr auto;column-gap:10pt;row-gap:9pt;align-items:center;position:relative}
.bars .lbl{font-size:8.5pt;font-weight:500;line-height:1.3}
.bars .track{position:relative;height:7pt;background:${PDF_COLORS.head};border-radius:1pt}
.bars .fill{position:absolute;inset:0 auto 0 0;background:${PDF_COLORS.brand};border-radius:1pt}
.bars .fill.over{background:${PDF_COLORS.danger}}
.bars .marker{position:absolute;top:-3pt;bottom:-3pt;border-left:.75pt dashed ${PDF_COLORS.secondary}}
.bars .val{font-size:8.5pt;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
.bars .val.over{color:${PDF_COLORS.danger};font-weight:600}
`;

export type DocumentOptions = { title: string; css?: string; body: string; lang?: string };

/** Vollständiges HTML-Dokument mit Schriften, Tokens und CSP. */
export function htmlDocument({ title, css, body, lang = "de" }: DocumentOptions): string {
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'"><title>${esc(title)}</title><style>${BASE_CSS}${css ?? ""}</style></head><body>${body}</body></html>`;
}

const TEMPLATE_FONT = PDF_TEMPLATE_FONT_FACES;

/**
 * Laufende Kopfzeile: Logo + Organisation links, Dokumentart rechts,
 * Haarlinie darunter (DESIGN.md §9.4). Chromium rendert sie auf jeder Seite.
 */
export function headerTemplate({ organization, documentType, logo, marginX = 18 }: { organization: string; documentType: string; logo?: string | null; marginX?: number }): string {
  const image = safeImageDataUrl(logo ?? appLogoDataUrl());
  return `<style>${TEMPLATE_FONT}</style><div style="width:100%;margin:3.9mm ${marginX}mm 0;padding:0 0 2.5mm;border-bottom:0.5pt solid ${PDF_COLORS.rule};display:flex;align-items:center;justify-content:space-between;font-family:'IBM Plex Sans',Helvetica,sans-serif;font-size:7.5pt;color:${PDF_COLORS.muted};-webkit-print-color-adjust:exact"><span style="display:flex;align-items:center;gap:5pt;color:${PDF_COLORS.ink};font-size:8pt;font-weight:600;letter-spacing:-.005em">${image ? `<img src="${image}" style="height:12pt;width:auto">` : ""}<span>${esc(organization)}</span></span><span>${esc(documentType)}</span></div>`;
}

/**
 * Abstand der Chromium-Fußzeilenvorlagen zur Unterkante, damit ihre Linie auf
 * derselben Höhe liegt wie die gestempelte Fußzeile zusammengesetzter PDFs
 * (compose.ts). Auch für die eigenen Fußzeilen der Briefdokumente.
 */
export const FOOTER_LIFT_MM = 3;

/** Laufende Fußzeile mit „Seite X von Y“. */
export function footerTemplate({ title, createdAt, marginX = 18 }: { title: string; createdAt: string; marginX?: number }): string {
  return `<style>${TEMPLATE_FONT}</style><div style="width:100%;margin:0 ${marginX}mm ${FOOTER_LIFT_MM}mm;padding-top:2.5mm;border-top:0.5pt solid ${PDF_COLORS.rule};display:flex;justify-content:space-between;gap:12pt;font-family:'IBM Plex Sans',Helvetica,sans-serif;font-size:7pt;color:${PDF_COLORS.muted}"><span style="max-width:45%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${esc(title)}</span><span>Erstellt am ${esc(createdAt)}</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`;
}

export function formatDateDe(value: string | Date | null | undefined): string {
  if (!value) return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join(".");
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" });
}

export function formatDateTimeDe(value: Date = new Date()): string {
  return value.toLocaleString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Key/value grid used in vouchers, cover facts and overview pages. */
export function factsHtml(rows: [string, string][], options: { mono?: string[]; mutedValues?: string[] } = {}): string {
  return `<dl class="facts">${rows
    .map(([label, value]) => {
      const classes = [options.mono?.includes(label) ? "mono" : "", value && options.mutedValues?.includes(value) ? "muted" : ""].filter(Boolean).join(" ");
      return `<div><dt>${esc(label)}</dt><dd${classes ? ` class="${classes}"` : ""}>${escLines(value || "—")}</dd></div>`;
    })
    .join("")}</dl>`;
}

/**
 * Dokumentfarbe als 0–1-Anteile für die pdf-lib-Ausweichrenderer:
 * `rgb(...pdfRgb("ink"))`. So nutzen beide Wege dieselben Tokens.
 */
export function pdfRgb(key: keyof typeof PDF_COLORS): [number, number, number] {
  const hex = PDF_COLORS[key].slice(1);
  return [0, 2, 4].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255) as [number, number, number];
}
