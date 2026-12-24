// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Lesbare PDF-Fassung einer reinen XML-Rechnung (XRechnung) im Orlina-Design. */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import sharp from "sharp";
import { winAnsiSafe, wrapText } from "@/lib/pdf";
import { withPdfFallback } from "@/lib/pdf-render/chromium";
import { chunkPdf, stampRunningElements, uniquifyFontSubsets, type RunningElements } from "@/lib/pdf-render/compose";
import { esc, escLines, formatDateTimeDe, htmlDocument, PDF_COLORS, pdfRgb, safeHref } from "@/lib/pdf-render/document";
import { readEmbeddedPages } from "./embedded";
import type { InvoiceFile, InvoiceView, Row } from "./present";

const MAX_FILES = 30, MAX_FILE_PAGES = 300, MAX_PIXELS = 40_000_000;
const LEGAL = "Lesbare Fassung, von Orlina aus der XML-Datei der E-Rechnung erzeugt. Maßgeblich ist die unverändert mitgespeicherte XML-Datei.";

type Attached = { file: InvoiceFile; pdf?: PDFDocument; image?: { data: string; png: boolean }; note: string };
/**
 * Eingebettete PDFs und Bilder werden angehängt; alles andere bleibt in der XML-Datei und wird nur genannt.
 * Die Dateien stammen von außen: PDFs öffnet zuerst der begrenzte Worker, Bilder werden neu erzeugt.
 */
async function readFiles(files: InvoiceFile[]): Promise<Attached[]> {
  const result: Attached[] = [];
  let pagesLeft = MAX_FILE_PAGES;
  for (const [index, file] of files.entries()) {
    if (!file.base64) { result.push({ file, note: file.url ? "Verweis" : "Nur genannt" }); continue; }
    if (index >= MAX_FILES) { result.push({ file, note: "Nur in der XML-Datei enthalten" }); continue; }
    const bytes = Buffer.from(file.base64, "base64");
    try {
      if (file.mime === "application/pdf" && bytes.subarray(0, 1024).includes("%PDF-")) {
        const plain = await readEmbeddedPages(bytes, pagesLeft);
        if (!plain) throw new Error("unreadable");
        const pdf = await PDFDocument.load(plain.bytes, { updateMetadata: false });
        pagesLeft -= plain.pages;
        result.push({ file, pdf, note: "Unten angefügt" });
        continue;
      }
      const png = bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if (file.mime.startsWith("image/") && (png || jpeg)) {
        const image = sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate().resize({ width: 2400, height: 2400, fit: "inside", withoutEnlargement: true });
        result.push({ file, image: { data: (await (png ? image.png() : image.jpeg({ quality: 90 })).toBuffer()).toString("base64"), png }, note: "Unten angefügt" });
        continue;
      }
    } catch { /* nicht darstellbar: nur nennen */ }
    result.push({ file, note: "Nur in der XML-Datei enthalten" });
  }
  return result;
}

const link = (value: string) => { const href = /^(?:https?):\/\//i.test(value) ? safeHref(value) : null; return href ? `<a href="${esc(href)}">${esc(value)}</a>` : escLines(value); };
const facts = (rows: Row[]) => `<dl class="facts">${rows.map((row) => `<div><dt>${esc(row.label)}</dt><dd>${link(row.value)}</dd></div>`).join("")}</dl>`;
const section = (title: string, body: string, meta = "") => `<h2 class="section-title"><span>${esc(title)}</span>${meta ? `<span class="meta">${esc(meta)}</span>` : ""}</h2>${body}`;

export function invoiceHtml(view: InvoiceView, attached: Attached[]): string {
  const css = `
    .doc-top{margin-top:0}
    .legal{margin-top:6pt;color:${PDF_COLORS.secondary};font-size:8.5pt}
    .infoblock dd{overflow-wrap:anywhere}
    .callout{margin-top:12pt}
    .callout ul{margin:3pt 0 0;padding-left:12pt}
    .parties{display:grid;grid-template-columns:1fr 1fr;gap:12pt;margin-top:16pt}
    .party h3{margin-bottom:4pt}
    .party dl{margin:0}
    .party dt{font-size:7.5pt;font-weight:500;color:${PDF_COLORS.muted};margin-top:4pt}
    .party dt:first-of-type{margin-top:0}
    .party dd{margin:0;font-size:9pt;line-height:1.4;overflow-wrap:anywhere}
    .facts dd{font-size:9pt;overflow-wrap:anywhere}
    .facts dt{overflow-wrap:anywhere}
    .section-title+.facts{border-top:0;margin-top:-9pt}
    table.data{table-layout:fixed}
    table.data td{overflow-wrap:anywhere}
    td .detail{margin-top:1.5pt;font-size:7.5pt;color:${PDF_COLORS.secondary};white-space:pre-line}
    .totals{margin:12pt 0 0 auto;width:112mm}
    .totals td{border-bottom:.5pt solid ${PDF_COLORS.hairline}}
    .totals tr.strong td{font-weight:700;border-top:.75pt solid ${PDF_COLORS.strong}}
    .extras .facts{grid-template-columns:72mm 1fr}
    .extras .facts dt,.extras .facts dd{font-size:7.5pt;padding:3pt 8pt 3pt 0}`;
  const party = (title: string, rows: Row[]) => `<div class="card party"><h3>${title}</h3>${rows.length ? `<dl>${rows.map((row) => `<dt>${esc(row.label)}</dt><dd>${escLines(row.value)}</dd>`).join("")}</dl>` : `<p class="muted">Keine Angaben</p>`}</div>`;
  const { lines } = view;
  const body = `<div class="doc-top"><div><h1>${esc(view.title)}</h1><p class="legal">${esc(LEGAL)}</p></div><dl class="infoblock card paper"><dt>Format</dt><dd>${esc(view.format)}</dd>${view.info.map((row) => `<dt>${esc(row.label)}</dt><dd>${esc(row.value)}</dd>`).join("")}</dl></div>
    ${view.warnings.length ? `<div class="callout warning"><strong>Hinweise zur Rechnung</strong><ul>${view.warnings.map((warning) => `<li>${esc(warning)}</li>`).join("")}</ul></div>` : ""}
    <div class="parties">${party("Rechnungssteller", view.seller)}${party("Rechnungsempfänger", view.buyer)}</div>
    ${section("Positionen", lines.length ? `<table class="data"><colgroup><col style="width:13mm"><col><col style="width:21mm"><col style="width:27mm"><col style="width:23mm"><col style="width:26mm"></colgroup><thead><tr><th>Pos.</th><th>Bezeichnung</th><th class="right">Menge</th><th class="right">Einzelpreis</th><th class="right">USt.</th><th class="right">Betrag netto</th></tr></thead><tbody>${lines.map((line) => `<tr${line.depth ? ' class="sub"' : ""}><td>${esc(line.position)}</td><td style="padding-left:${6 + Math.min(line.depth, 6) * 8}pt">${esc(line.name)}${line.details.map((detail) => `<div class="detail">${esc(detail)}</div>`).join("")}</td><td class="right">${esc(line.quantity)}</td><td class="right">${esc(line.price)}</td><td class="right">${esc(line.vat)}</td><td class="right">${esc(line.net)}</td></tr>`).join("")}</tbody></table>` : `<p class="muted">Die Rechnung enthält keine einzelnen Positionen.</p>`)}
    <table class="data totals avoid"><colgroup><col><col style="width:36mm"></colgroup><tbody>${view.totals.map((row) => `<tr${row.strong ? ' class="strong"' : ""}><td>${esc(row.label)}</td><td class="right num">${esc(row.value)}</td></tr>`).join("")}</tbody></table>
    ${view.vat.length ? section("Umsatzsteuer", `<table class="data"><thead><tr><th>Art</th><th class="right">Satz</th><th class="right">Nettobetrag</th><th class="right">Steuerbetrag</th></tr></thead><tbody>${view.vat.map((row) => `<tr><td>${esc(row.category)}${row.note ? `<div class="detail">${esc(row.note)}</div>` : ""}</td><td class="right">${esc(row.rate)}</td><td class="right num">${esc(row.base)}</td><td class="right num">${esc(row.tax)}</td></tr>`).join("")}</tbody></table>`) : ""}
    ${view.payment.length ? section("Zahlung", facts(view.payment)) : ""}
    ${view.notes.length ? section("Hinweise des Rechnungsstellers", facts(view.notes)) : ""}
    ${view.parties.map((entry) => section(entry.title, facts(entry.rows))).join("")}
    ${view.references.length ? section("Bezüge und Kennungen", facts(view.references)) : ""}
    ${attached.length ? section("Anlagen der Rechnung", `<table class="data"><thead><tr><th>Datei</th><th>Beschreibung</th><th style="width:40mm">Fundort</th></tr></thead><tbody>${attached.map(({ file, note }) => `<tr><td>${esc(file.name)}</td><td>${esc(file.description)}${file.url ? `<div class="detail">${link(file.url)}</div>` : ""}</td><td>${esc(note)}</td></tr>`).join("")}</tbody></table>`) : ""}
    ${view.extras.length ? `<div class="extras">${section("Weitere technische Angaben", facts(view.extras))}</div>` : ""}`;
  return htmlDocument({ title: view.title, css, body });
}

async function chromiumInvoice(view: InvoiceView, attached: Attached[]): Promise<Uint8Array> {
  const out = await PDFDocument.create(), stamps: { index: number; elements: RunningElements }[] = [];
  const elements = { organization: "Orlina", documentType: "E-Rechnung (lesbare Fassung)", footerTitle: view.title };
  const append = async (html: string) => {
    const part = await PDFDocument.load(await chunkPdf(html));
    for (const page of await out.copyPages(part, part.getPageIndices())) { out.addPage(page); stamps.push({ index: out.getPageCount() - 1, elements }); }
  };
  await append(invoiceHtml(view, attached));
  await appendFiles(out, attached, async (name, image) => append(htmlDocument({ title: name, css: "img{max-width:100%;max-height:215mm;object-fit:contain}p{margin-bottom:8pt}", body: `<p class="muted">Anlage der Rechnung: ${esc(name)}</p><img src="data:image/${image.png ? "png" : "jpeg"};base64,${image.data}" alt="">` })));
  await stampRunningElements(out, stamps, formatDateTimeDe());
  uniquifyFontSubsets(out);
  return finish(out, view);
}
async function appendFiles(out: PDFDocument, attached: Attached[], addImage: (name: string, image: NonNullable<Attached["image"]>) => Promise<void>) {
  for (const { file, pdf, image } of attached) {
    if (pdf) for (const page of await out.copyPages(pdf, pdf.getPageIndices())) out.addPage(page);
    if (image) await addImage(file.name, image);
  }
}
function finish(out: PDFDocument, view: InvoiceView): Promise<Uint8Array> {
  out.setTitle(view.title); out.setSubject(LEGAL); out.setAuthor("Orlina"); out.setCreator("Orlina"); out.setProducer("Orlina"); out.setLanguage("de-DE");
  return out.save();
}

/** Schlichter Ausweichweg ohne Chromium: dieselben Angaben als fortlaufender Text. */
async function legacyInvoice(view: InvoiceView, attached: Attached[]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), W = 595.28, H = 841.89, M = 51;
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([W, H]), y = H - M - 14;
  const write = (value: string, { size = 9.5, strong = false, gap = 0, x = M, color = "ink" as keyof typeof PDF_COLORS } = {}) => {
    const font = strong ? bold : regular;
    y -= gap;
    for (const paragraph of winAnsiSafe(value, { keepNewlines: true }).split("\n")) for (const part of wrapText(paragraph, font, size, W - M - x)) {
      if (y < 60) { page = pdf.addPage([W, H]); y = H - M - 14; }
      page.drawText(part, { x, y, size, font, color: rgb(...pdfRgb(color)) });
      y -= size * 1.4;
    }
  };
  const block = (title: string, rows: Row[]) => { if (!rows.length) return; write(title, { size: 12.5, strong: true, gap: 12 }); for (const row of rows) write(`${row.label}: ${row.value}`, { gap: 2 }); };
  write(view.title, { size: 20, strong: true });
  write(LEGAL, { size: 8.5, color: "secondary" });
  block("Angaben", [{ label: "Format", value: view.format }, ...view.info]);
  block("Hinweise zur Rechnung", view.warnings.map((value) => ({ label: "Hinweis", value })));
  block("Rechnungssteller", view.seller);
  block("Rechnungsempfänger", view.buyer);
  write("Positionen", { size: 12.5, strong: true, gap: 12 });
  for (const line of view.lines) {
    const x = M + Math.min(line.depth, 6) * 10;
    write(`${line.position} ${line.name}`, { strong: true, gap: 4, x });
    write([line.quantity, line.price && `Einzelpreis ${line.price}`, line.vat && `USt. ${line.vat}`, `Netto ${line.net}`].filter(Boolean).join(" · "), { x });
    for (const detail of line.details) write(detail, { size: 8.5, color: "secondary", x });
  }
  block("Summen", view.totals);
  block("Umsatzsteuer", view.vat.map((row) => ({ label: [row.category, row.rate].filter(Boolean).join(" "), value: [`Netto ${row.base}`, `Steuer ${row.tax}`, row.note].filter(Boolean).join(" · ") })));
  block("Zahlung", view.payment);
  block("Hinweise des Rechnungsstellers", view.notes);
  for (const entry of view.parties) block(entry.title, entry.rows);
  block("Bezüge und Kennungen", view.references);
  block("Anlagen der Rechnung", attached.map(({ file, note }) => ({ label: file.name, value: [file.description, file.url, note].filter(Boolean).join(" · ") })));
  block("Weitere technische Angaben", view.extras);
  await appendFiles(pdf, attached, async (name, image) => {
    const embedded = image.png ? await pdf.embedPng(Buffer.from(image.data, "base64")) : await pdf.embedJpg(Buffer.from(image.data, "base64"));
    const size = embedded.scaleToFit(W - 2 * M, H - 2 * M - 30);
    page = pdf.addPage([W, H]); y = H - M - 14;
    write(`Anlage der Rechnung: ${name}`, { color: "muted" });
    page.drawImage(embedded, { x: M, y: H - M - 30 - size.height, ...size });
  });
  return finish(pdf, view);
}

export async function renderInvoicePdf(view: InvoiceView): Promise<Uint8Array> {
  const attached = await readFiles(view.files);
  return withPdfFallback(() => chromiumInvoice(view, attached), () => legacyInvoice(view, attached), "E-Rechnung");
}
