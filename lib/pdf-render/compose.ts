// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Zusammensetzen mehrteiliger PDFs: Inhaltsabschnitte werden einzeln mit
 * Chromium gerendert (ohne Kopf-/Fußzeile), mit pdf-lib zusammengeführt und
 * anschließend auf allen erzeugten Seiten mit einer einheitlichen laufenden
 * Kopf- und Fußzeile versehen („Seite X von Y“ über das Gesamtdokument).
 * Angehängte Original-PDFs werden nicht gestempelt und nicht verändert.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, type PDFPage } from "pdf-lib";
import { renderPdf, type PdfFormat } from "./chromium";
import { appLogoDataUrl, esc, htmlDocument, PDF_COLORS, safeImageDataUrl } from "./document";

export const CHUNK_MARGIN = { top: 24, right: 18, bottom: 20, left: 18 };

export function chunkPdf(html: string, options: { format?: PdfFormat; landscape?: boolean; margin?: typeof CHUNK_MARGIN } = {}) {
  return renderPdf(html, { format: options.format ?? "A4", landscape: options.landscape ?? false, margin: options.margin ?? CHUNK_MARGIN });
}

export type RunningElements = {
  /** Linker Teil der Kopfzeile (Organisation). */
  organization: string;
  /** Rechter Teil der Kopfzeile (Dokumentart). */
  documentType: string;
  /** Optionale zweite Kopfzeile (z. B. Exportauswahl), wird umbrochen. */
  headerNote?: string;
  /** Linker Teil der Fußzeile. */
  footerTitle: string;
  logo?: string | null;
};

const MM = 72 / 25.4;

/**
 * Stempelt Kopf- und Fußzeilen auf die angegebenen Seiten. Pro Seite kann
 * der Inhalt variieren (z. B. andere Tabellen eines Exports).
 */
export async function stampRunningElements(doc: PDFDocument, pages: { index: number; elements: RunningElements }[], createdAt: string) {
  if (!pages.length) return;
  const total = doc.getPageCount();
  const all = doc.getPages();
  const sizes = new Map<string, string>();
  const sheets = pages.map(({ index, elements }) => {
    const page: PDFPage = all[index];
    const width = page.getWidth(), height = page.getHeight();
    const key = `${width.toFixed(2)}x${height.toFixed(2)}`;
    if (!sizes.has(key)) sizes.set(key, `s${sizes.size}`);
    const name = sizes.get(key)!;
    const logo = safeImageDataUrl(elements.logo === undefined ? appLogoDataUrl() : elements.logo);
    return `<section class="sheet" style="page:${name};width:${width}pt;height:${height}pt">
      <header style="left:${CHUNK_MARGIN.left}mm;right:${CHUNK_MARGIN.right}mm;top:9mm">
        <div class="row"><span class="org">${logo ? `<img src="${logo}" alt="">` : ""}<span>${esc(elements.organization)}</span></span><span>${esc(elements.documentType)}</span></div>
        ${elements.headerNote ? `<div class="note">${esc(elements.headerNote)}</div>` : ""}
      </header>
      <footer style="left:${CHUNK_MARGIN.left}mm;right:${CHUNK_MARGIN.right}mm;bottom:8mm">
        <span class="title">${esc(elements.footerTitle)}</span><span>Erstellt am ${esc(createdAt)}</span><span>Seite ${index + 1} von ${total}</span>
      </footer>
    </section>`;
  });
  const pageRules = [...sizes.entries()].map(([key, name]) => {
    const [w, h] = key.split("x");
    return `@page ${name}{size:${w}pt ${h}pt;margin:0}`;
  }).join("");
  const css = `${pageRules}
    body{background:transparent}
    .sheet{position:relative;break-after:page;overflow:hidden}
    .sheet:last-child{break-after:auto}
    header,footer{position:absolute;font-size:7.5pt;color:${PDF_COLORS.muted}}
    header{border-bottom:.5pt solid ${PDF_COLORS.rule};padding-bottom:2.5mm}
    header .row{display:flex;justify-content:space-between;align-items:center;gap:12pt}
    header .org{display:flex;align-items:center;gap:5pt;color:${PDF_COLORS.ink};font-size:8pt;font-weight:600;letter-spacing:-.005em}
    header img{height:12pt;width:auto}
    header .note{margin-top:1.5mm;font-size:7pt;line-height:1.35;color:${PDF_COLORS.secondary};max-height:9mm;overflow:hidden}
    footer{display:flex;justify-content:space-between;gap:12pt;border-top:.5pt solid ${PDF_COLORS.rule};padding-top:2.5mm;font-size:7pt}
    footer .title{max-width:45%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`;
  const overlay = await renderPdf(htmlDocument({ title: "Overlay", css, body: sheets.join("") }), { preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  const embedded = await doc.embedPdf(overlay, pages.map((_, i) => i));
  pages.forEach(({ index }, i) => {
    const page = all[index];
    page.drawPage(embedded[i], { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() });
  });
}

/**
 * Chromium vergibt in jedem einzeln gerenderten Teil dieselben Subset-Präfixe
 * (z. B. „AAAAAA+IBMPlexSans-Regular“). Nach dem Zusammenführen kollidieren
 * sie, was pdf.js-basierte Viewer bei Textauswahl/Suche verwirrt. Vergibt je
 * eingebetteter Schrift (FontDescriptor) ein eindeutiges Präfix und überträgt
 * es auf CIDFont und Type0-Font. Nur doppelt vorkommende Namen werden ersetzt.
 */
export function uniquifyFontSubsets(doc: PDFDocument) {
  const ctx = doc.context;
  const counts = new Map<string, number>();
  const fonts: PDFDict[] = [], descriptors = new Map<string, PDFDict>();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue;
    const type = obj.get(PDFName.of("Type"))?.toString();
    if (type === "/FontDescriptor") {
      descriptors.set(ref.toString(), obj);
      const name = obj.get(PDFName.of("FontName"))?.toString() ?? "";
      counts.set(name, (counts.get(name) ?? 0) + 1);
    } else if (type === "/Font") fonts.push(obj);
  }
  let next = 0;
  const tagFor = new Map<string, string>();
  const makeTag = () => {
    let n = next++, tag = "";
    for (let i = 0; i < 6; i++) { tag = String.fromCharCode(65 + (n % 26)) + tag; n = Math.floor(n / 26); }
    return `G${tag.slice(1)}`;
  };
  const rename = (dict: PDFDict, key: string, tag: string) => {
    const value = dict.get(PDFName.of(key))?.toString();
    if (value && /^\/[A-Z]{6}\+/.test(value)) dict.set(PDFName.of(key), PDFName.of(`${tag}+${value.slice(8)}`));
  };
  for (const [ref, descriptor] of descriptors) {
    const name = descriptor.get(PDFName.of("FontName"))?.toString() ?? "";
    if ((counts.get(name) ?? 0) < 2) continue;
    const tag = makeTag();
    tagFor.set(ref, tag);
    rename(descriptor, "FontName", tag);
  }
  if (!tagFor.size) return;
  const descriptorTag = (font: PDFDict) => {
    const ref = font.get(PDFName.of("FontDescriptor"));
    return ref instanceof PDFRef ? tagFor.get(ref.toString()) : undefined;
  };
  for (const font of fonts) {
    let tag = descriptorTag(font);
    if (!tag) {
      const descendants = font.lookupMaybe(PDFName.of("DescendantFonts"), PDFArray);
      const child = descendants?.lookupMaybe(0, PDFDict);
      if (child) tag = descriptorTag(child);
    }
    if (tag) rename(font, "BaseFont", tag);
  }
}

export { MM };
