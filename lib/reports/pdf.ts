// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Modularer Report-Baukasten (DESIGN.md §9.5/§9.6/§9.10).
 *
 * Die Bausteine (Deckblatt, Faktenseite, Diagramm, Tabelle, Bild, angehängte
 * PDFs, Lesezeichen) werden zunächst aufgezeichnet. `finish()` rendert die
 * erzeugten Seiten mit Chromium aus HTML-Templates, fügt Originaldokumente
 * unverändert an, ergänzt ein Inhaltsverzeichnis, stempelt eine einheitliche
 * Kopf-/Fußzeile („Seite X von Y“) auf die erzeugten Seiten und schreibt die
 * PDF-Lesezeichen. Ist Chromium nicht verfügbar, werden dieselben Bausteine
 * mit dem bisherigen pdf-lib-Renderer ausgegeben.
 *
 * Originale Dateien und signierte Byte-Ströme werden nie verändert; nur die
 * Kopie im Report wird (wie bisher) mit eingefrorenen Formularfeldern
 * übernommen.
 */
import { PDFDocument, PDFHexString, PDFName, type PDFRef } from "pdf-lib";
import { PdfRendererUnavailable } from "@/lib/pdf-render/chromium";
import { chunkPdf, stampRunningElements, uniquifyFontSubsets, type RunningElements } from "@/lib/pdf-render/compose";
import { esc, escLines, formatDateTimeDe, htmlDocument, PDF_COLORS } from "@/lib/pdf-render/document";
import { tableHtml, tablePageFormat, type Table } from "@/lib/export";
import { LegacyReportPdf } from "./pdf-legacy";

export { safeText, wrapText, pdfResponse } from "./pdf-legacy";

type ChartRow = { label: string; value: number; display: string };
type Op =
  | { type: "bookmark"; title: string; level: number }
  | { type: "cover"; title: string; subtitle: string; lines: string[]; level: number }
  | { type: "facts"; title: string; subtitle: string; facts: [string, string][]; level: number }
  | { type: "table"; table: Table }
  | { type: "append"; bytes: Uint8Array; title: string | null; level: number }
  | { type: "image"; bytes: Uint8Array; mime: string; title: string }
  | { type: "chart"; title: string; subtitle: string; rows: ChartRow[]; marker?: number };

type Bookmark = { title: string; page: number; level: number };

const MAX_IMPORT_BYTES = 300 * 1024 * 1024;
const MAX_PAGES = 2500;

const REPORT_CSS = `
  .cover{min-height:228mm;display:flex;flex-direction:column}
  .cover .spacer{flex:1 1 0;max-height:70mm}
  .cover h1{font-size:28pt;line-height:1.15;letter-spacing:-.02em;max-width:150mm}
  .cover .sub{margin-top:8pt;font-size:14pt;color:${PDF_COLORS.secondary}}
  .cover .lines{margin-top:26pt;max-width:150mm}
  .cover .lines p{padding:6pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline};font-size:10.5pt}
  .cover .lines p:first-child{border-top:.5pt solid ${PDF_COLORS.hairline}}
  .cover .lines p.heading{font-weight:600;color:${PDF_COLORS.secondary};font-size:9pt;border-top:0;padding-top:14pt}
  .section{min-height:228mm;display:flex;flex-direction:column}
  .section .spacer{flex:1 1 0;max-height:46mm}
  .section .no{font-size:9pt;font-weight:500;color:${PDF_COLORS.brand}}
  .section h1{font-size:22pt;margin-top:4pt;letter-spacing:-.015em}
  .section .sub{margin-top:6pt;font-size:11pt;color:${PDF_COLORS.secondary}}
  .section .lines{margin-top:20pt;max-width:160mm}
  .section .lines p{margin-top:6pt;font-size:10pt;color:${PDF_COLORS.ink}}
  .section .contents{margin-top:22pt;max-width:160mm}
  .section .contents .label{font-size:9pt;font-weight:600;color:${PDF_COLORS.secondary};padding-bottom:4pt;border-bottom:.5pt solid ${PDF_COLORS.hairline}}
  .section .contents ol{list-style:none;margin:0;padding:0}
  .section .contents li{padding:4pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline};font-size:9.5pt;overflow-wrap:anywhere}
  .section .contents .more{margin-top:5pt;font-size:9pt;color:${PDF_COLORS.secondary}}
  .facts-page h1{font-size:20pt}
  .facts-page .sub{margin-top:3pt;color:${PDF_COLORS.secondary}}
  .facts-page .facts{margin-top:16pt}
  .facts-page .facts dt{width:auto}
  .amount{display:inline-grid;margin-top:12pt;padding:10pt 14pt;border:.5pt solid ${PDF_COLORS.rule};background:${PDF_COLORS.fill};border-radius:4pt}
  .amount .value{font-size:20pt;font-weight:600;font-variant-numeric:tabular-nums;margin-top:1pt}
  .group{margin-top:12pt;break-inside:avoid}
  .vch{font-size:9.5pt;line-height:1.4;color:${PDF_COLORS.ink}}
  .vch .num{font-variant-numeric:tabular-nums}
  .vch .muted{color:${PDF_COLORS.muted}}
  .vch-head{display:flex;justify-content:space-between;align-items:flex-end;gap:18pt;padding-bottom:10pt;border-bottom:1.25pt solid ${PDF_COLORS.ink}}
  .vch-kicker{font-size:7.5pt;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:${PDF_COLORS.brand}}
  .vch-id h1{margin-top:3pt;font-size:17pt;line-height:1.2;font-weight:600;letter-spacing:-.01em;overflow-wrap:anywhere}
  .vch-meta{display:grid;grid-template-columns:auto auto;column-gap:12pt;row-gap:2pt;margin:0;flex-shrink:0}
  .vch-meta div{display:contents}
  .vch-meta dt{font-size:7.5pt;color:${PDF_COLORS.muted};text-align:right;padding-top:1.5pt}
  .vch-meta dd{margin:0;font-size:9.5pt;white-space:nowrap}
  .vch-meta dd.strong{font-size:11pt;font-weight:600}
  .vch-note{margin-top:10pt;padding:6pt 9pt;border-left:2pt solid ${PDF_COLORS.warning};background:${PDF_COLORS.warningWash};color:${PDF_COLORS.warningInk};font-size:9pt}
  .vch-strip{display:grid;grid-template-columns:1.25fr 1fr 1fr;margin-top:14pt;border-top:.5pt solid ${PDF_COLORS.rule};border-bottom:.5pt solid ${PDF_COLORS.rule}}
  .vch-strip>div{display:flex;flex-direction:column;justify-content:flex-end;gap:2pt;padding:8pt 10pt}
  .vch-strip>div+div{border-left:.5pt solid ${PDF_COLORS.hairline}}
  .vch-strip>.main{padding-left:0}
  .vch-strip .l{font-size:7.5pt;color:${PDF_COLORS.muted}}
  .vch-strip .v{font-size:19pt;line-height:1.15;font-weight:600;font-variant-numeric:tabular-nums;letter-spacing:-.01em}
  .vch-strip .v2{font-size:11pt;font-weight:500;overflow-wrap:anywhere}
  .vch-sec{margin-top:15pt;break-inside:avoid}
  .vch-sec h2{display:flex;align-items:center;gap:6pt;font-size:7.5pt;font-weight:600;letter-spacing:.1em;text-transform:uppercase;color:${PDF_COLORS.secondary};padding-bottom:4pt;border-bottom:.5pt solid ${PDF_COLORS.rule}}
  .vch-sec h2 .count{font-weight:500;letter-spacing:0;color:${PDF_COLORS.muted}}
  .vch-grid{display:grid;grid-template-columns:1fr 1fr;column-gap:18pt;margin:0}
  .vch-grid .vf{padding:5pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline}}
  .vch-grid .vf.wide{grid-column:1 / -1}
  .vch-grid dt{font-size:7.5pt;color:${PDF_COLORS.muted}}
  .vch-grid dd{margin:1pt 0 0;overflow-wrap:anywhere}
  .vch-steps{width:100%;border-collapse:collapse;font-size:9pt}
  .vch-steps th,.vch-steps td{text-align:left;padding:4.5pt 8pt 4.5pt 0;border-bottom:.5pt solid ${PDF_COLORS.hairline};vertical-align:top}
  .vch-steps thead th{font-size:7.5pt;font-weight:500;color:${PDF_COLORS.muted};padding-top:5pt}
  .vch-steps tbody th{font-weight:500;width:34%}
  .vch-steps td.num{white-space:nowrap;width:26%}
  .vch-docs{margin:5pt 0 0;padding-left:15pt;columns:2;column-gap:22pt;font-size:8.5pt}
  .vch-docs li{padding:1.5pt 0;break-inside:avoid;overflow-wrap:anywhere}
  .vch-empty{margin-top:5pt}
  .application .kicker{font-size:9pt;font-weight:500;color:${PDF_COLORS.brand};text-transform:uppercase;letter-spacing:.06em}
  .application h1{margin-top:2pt;overflow-wrap:anywhere}
  .amounts{display:flex;flex-wrap:wrap;gap:8pt;margin-top:12pt}
  .amounts .amount{margin-top:0;min-width:58mm}
  .amount .muted-value{font-size:12pt;font-weight:500;color:${PDF_COLORS.secondary}}
  .application ol{margin:6pt 0 0;padding-left:14pt}
  .application li{padding:2pt 0;overflow-wrap:anywhere}
  .group h2{font-size:10.5pt;padding-bottom:3pt;border-bottom:.75pt solid ${PDF_COLORS.brand};margin-bottom:0}
  .group ul{margin:6pt 0 0;padding-left:12pt}
  .group li{margin-top:2pt}
  .facts-page .group .facts{margin-top:0;border-top:0}
  .chart h1{font-size:18pt}
  .chart .sub{margin-top:3pt;color:${PDF_COLORS.secondary};max-width:160mm}
  .chart .bars{margin-top:18pt}
  .chart .legend{margin-top:16pt;display:flex;gap:16pt;font-size:7.5pt;color:${PDF_COLORS.muted}}
  .chart .legend i{display:inline-block;width:10pt;height:6pt;margin-right:4pt;vertical-align:middle}
  .image-page{text-align:center}
  .image-page img{max-width:100%;max-height:220mm;object-fit:contain;box-shadow:0 0 0 .5pt ${PDF_COLORS.rule}}
  .image-page p{margin-top:8pt;font-size:8pt;color:${PDF_COLORS.muted}}
  .toc h1{font-size:20pt;margin-bottom:14pt}
  .toc ol{list-style:none;padding:0;margin:0}
  .toc li{display:flex;align-items:baseline;gap:6pt;padding:3.5pt 0;font-size:10pt;break-inside:avoid}
  .toc li.l0{font-weight:600;padding-top:9pt}
  .toc li.l1{padding-left:6mm}
  .toc li.l2{padding-left:12mm;font-size:9pt;color:${PDF_COLORS.secondary}}
  .toc .title{flex:0 1 auto;overflow:hidden}
  .toc .dots{flex:1 1 auto;border-bottom:.75pt dotted ${PDF_COLORS.rule};transform:translateY(-3pt);min-width:12pt}
  .toc .page{flex:0 0 auto;font-variant-numeric:tabular-nums}
`;

const MONO_LABELS = new Set(["IBAN", "Antragsnummer", "Antrag / Geschäftsbedarf", "Buchungsnummer"]);

function factsGrid(rows: [string, string][]): string {
  return `<dl class="facts">${rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd${MONO_LABELS.has(label) ? ' class="mono"' : ""}>${escLines(value || "—")}</dd></div>`).join("")}</dl>`;
}

const MAX_COVER_CONTENTS = 14;

/** Titel der Einträge, die ein Abschnittsdeckblatt bis zum nächsten Deckblatt einleitet. */
function sectionContents(ops: Op[], coverIndex: number): string[] {
  const titled: { title: string; level: number }[] = [];
  for (let i = coverIndex + 1; i < ops.length; i++) {
    const op = ops[i];
    if (op.type === "cover") break;
    if (op.type === "bookmark" || op.type === "facts") titled.push({ title: op.title, level: op.level });
    else if (op.type === "chart") titled.push({ title: op.title, level: 1 });
    else if (op.type === "table") titled.push({ title: op.table.title, level: 1 });
    else if (op.type === "append" && op.title) titled.push({ title: op.title, level: op.level });
  }
  const top = Math.min(...titled.map((entry) => entry.level));
  return [...new Set(titled.filter((entry) => entry.level === top).map((entry) => entry.title))];
}

function contentsHtml(contents: string[]): string {
  if (!contents.length) return "";
  const shown = contents.slice(0, MAX_COVER_CONTENTS);
  const rest = contents.length - shown.length;
  return `<div class="contents"><p class="label">Enthält ${contents.length === 1 ? "1 Eintrag" : `${contents.length} Einträge`}</p><ol>${shown.map((title) => `<li>${esc(title)}</li>`).join("")}</ol>${rest > 0 ? `<p class="more">… und ${rest} weitere</p>` : ""}</div>`;
}

function coverHtml(op: Extract<Op, { type: "cover" }>, first: boolean, sectionNo: number, contents: string[] = []): string {
  const lines = op.lines.map((line) => (line === "Inhaltsübersicht" ? `<p class="heading">${esc(line)}</p>` : `<p>${escLines(line)}</p>`)).join("");
  if (first) {
    return `<div class="cover"><div class="spacer"></div><h1>${esc(op.title)}</h1><p class="sub">${esc(op.subtitle)}</p>${lines ? `<div class="lines">${lines}</div>` : ""}<p class="small muted" style="margin-top:auto;padding-top:18pt">Erstellt am ${esc(formatDateTimeDe())}</p></div>`;
  }
  return `<div class="section"><div class="spacer"></div><div class="no">Abschnitt ${sectionNo}</div><h1>${esc(op.title)}</h1><p class="sub">${esc(op.subtitle)}</p>${lines ? `<div class="lines">${lines}</div>` : ""}${contentsHtml(contents)}</div>`;
}

const APPLICATION_AMOUNTS = ["Beantragter Betrag", "Genehmigter / eingeplanter Betrag"];

/** Übersichtsseite je Antrag in den Antragsexporten (Sitzung, Finanzübersicht). */
function applicationHtml(op: Extract<Op, { type: "facts" }>): string {
  const map = new Map(op.facts);
  const number = map.get("Antragsnummer") ?? "";
  const title = number && op.title.startsWith(`${number} / `) ? op.title.slice(number.length + 3) : op.title;
  const used = new Set<string>(["Antragsnummer", "Unterlagen", "Haushaltstitel", ...APPLICATION_AMOUNTS]);
  const amounts = APPLICATION_AMOUNTS.filter((label) => map.has(label))
    .map((label) => `<div class="amount"><span class="label">${esc(label)}</span><span class="value${map.get(label) === "Nicht freigegeben" ? " muted-value" : ""}">${esc(map.get(label))}</span></div>`)
    .join("");
  const titles = (map.get("Haushaltstitel") ?? "").split(";").map((entry) => entry.trim()).filter(Boolean);
  const rest = op.facts.filter(([label]) => !used.has(label));
  const files = (map.get("Unterlagen") ?? "").split(";").map((file) => file.trim()).filter(Boolean);
  const noFiles = !files.length || map.get("Unterlagen") === "Keine freigegebenen Antragsunterlagen vorhanden";
  return `<div class="facts-page voucher application">
    <div class="voucher-head"><div><p class="kicker">Antrag</p><h1>${esc(title)}</h1><p class="sub">${esc(op.subtitle)}</p></div>${number ? `<div class="number">${esc(number)}</div>` : ""}</div>
    ${amounts ? `<div class="amounts">${amounts}</div>` : ""}
    ${rest.length ? `<section class="group"><h2>Angaben</h2>${factsGrid(rest)}</section>` : ""}
    ${map.has("Haushaltstitel") ? `<section class="group"><h2>Haushaltstitel</h2>${titles.length > 1 ? `<ul>${titles.map((entry) => `<li>${esc(entry)}</li>`).join("")}</ul>` : `<p style="margin-top:6pt">${esc(titles[0] ?? "—")}</p>`}</section>` : ""}
    ${map.has("Unterlagen") ? `<section class="group"><h2>Unterlagen in diesem Export</h2>${noFiles ? `<p style="margin-top:6pt" class="muted">${esc(map.get("Unterlagen"))}</p>` : `<ol>${files.map((file) => `<li>${esc(file)}</li>`).join("")}</ol>`}</section>` : ""}
  </div>`;
}

const VOUCHER_KNOWN = new Set([
  "Buchungstag", "Betrag", "Haushaltstitel", "Antrag / Geschäftsbedarf", "Kontoinhaber", "IBAN", "Bank", "Verwendungszweck",
  "Sitzung", "Buchungsstand", "Angelegt von", "Angelegt am", "Anweisung erteilt", "Erste Unterschrift", "Zweite Unterschrift", "Unterlagen",
]);

/** Splits "Name / 12.03.2026, 14:05" or "Name / 21. November 2026 um 16:18" into person and time; other texts stay a single note. */
function splitSignature(value: string | undefined): { person: string; time: string } | { note: string } {
  if (!value) return { note: "—" };
  const index = value.lastIndexOf(" / ");
  if (index > 0 && /^\d{1,2}\.\s?(?:\d{1,2}\.\d{4}|\p{L}+ \d{4})/u.test(value.slice(index + 3))) return { person: value.slice(0, index), time: value.slice(index + 3) };
  return { note: value };
}

/**
 * Buchungsbeleg (DESIGN.md §9): one A4 page in a document layout. Only the
 * recorded facts are shown; nothing is added or derived beyond splitting the
 * existing "Name / Zeitpunkt" values into table cells.
 */
function voucherHtml(op: Extract<Op, { type: "facts" }>): string {
  const map = new Map(op.facts);
  const value = (label: string) => map.get(label) || "—";
  const number = op.title.replace(/^Buchungsbeleg\s*/, "");
  const state = map.get("Buchungsstand") ?? "";
  const correction = state.startsWith("Korrektur zu");
  const stateShort = correction ? state.slice(0, state.indexOf(". ") > 0 ? state.indexOf(". ") : state.length) : state || "—";
  const reason = correction && state.indexOf(". ") > 0 ? state.slice(state.indexOf(". ") + 2) : "";
  const steps: [string, { person: string; time: string } | { note: string }][] = [
    ["Angelegt", { person: value("Angelegt von"), time: value("Angelegt am") }],
    ["Erste Unterschrift", splitSignature(map.get("Erste Unterschrift"))],
    ["Zweite Unterschrift", splitSignature(map.get("Zweite Unterschrift"))],
    ["Anweisung erteilt", { person: "", time: value("Anweisung erteilt") }],
  ];
  const files = (map.get("Unterlagen") ?? "").split(";").map((file) => file.trim()).filter(Boolean);
  const noFiles = !files.length || map.get("Unterlagen") === "Keine Unterlagen";
  const rest = op.facts.filter(([label]) => !VOUCHER_KNOWN.has(label));
  const field = (label: string, content: string, wide = false, numeric = false) =>
    `<div class="vf${wide ? " wide" : ""}"><dt>${esc(label)}</dt><dd${numeric ? ' class="num"' : ""}>${escLines(content)}</dd></div>`;
  return `<article class="vch">
    <header class="vch-head">
      <div class="vch-id"><p class="vch-kicker">Buchungsbeleg</p><h1>${esc(op.subtitle)}</h1></div>
      <dl class="vch-meta">
        <div><dt>Beleg-Nr.</dt><dd class="num strong">${esc(number)}</dd></div>
        <div><dt>Buchungstag</dt><dd class="num">${esc(value("Buchungstag"))}</dd></div>
        <div><dt>Buchungsstand</dt><dd>${esc(stateShort)}</dd></div>
      </dl>
    </header>
    ${correction ? `<p class="vch-note"><strong>Korrekturbuchung.</strong> ${esc(stateShort)}${reason ? ` · Begründung: ${esc(reason)}` : ""}</p>` : ""}
    <section class="vch-strip">
      <div class="main"><span class="l">Auszahlungsbetrag</span><span class="v">${esc(value("Betrag"))}</span></div>
      <div><span class="l">Haushaltstitel</span><span class="v2 num">${esc(value("Haushaltstitel"))}</span></div>
      <div><span class="l">Antrag / Geschäftsbedarf</span><span class="v2 num">${esc(value("Antrag / Geschäftsbedarf"))}</span></div>
    </section>
    <section class="vch-sec">
      <h2>Zahlungsempfänger</h2>
      <dl class="vch-grid">
        ${field("Kontoinhaber", value("Kontoinhaber"))}
        ${field("Bank", value("Bank"))}
        ${field("IBAN", value("IBAN"), true, true)}
        ${field("Verwendungszweck", value("Verwendungszweck"), true)}
      </dl>
    </section>
    <section class="vch-sec">
      <h2>Bezug</h2>
      <dl class="vch-grid">${field("Sitzung", value("Sitzung"), true)}${rest.map(([label, content]) => field(label, content || "—", true)).join("")}</dl>
    </section>
    <section class="vch-sec">
      <h2>Anweisung und Freigabe</h2>
      <table class="vch-steps">
        <thead><tr><th>Schritt</th><th>Person</th><th>Zeitpunkt</th></tr></thead>
        <tbody>${steps.map(([label, entry]) => `<tr><th scope="row">${esc(label)}</th>${"note" in entry ? `<td colspan="2" class="muted">${esc(entry.note)}</td>` : `<td>${esc(entry.person || "—")}</td><td class="num">${esc(entry.time)}</td>`}</tr>`).join("")}</tbody>
      </table>
    </section>
    <section class="vch-sec">
      <h2>Unterlagen${noFiles ? "" : ` <span class="count">${files.length}</span>`}</h2>
      ${noFiles ? `<p class="muted vch-empty">${esc(map.get("Unterlagen") || "Keine Unterlagen")}</p>` : `<ol class="vch-docs">${files.map((file) => `<li>${esc(file)}</li>`).join("")}</ol>`}
    </section>
  </article>`;
}

function factsHtml(op: Extract<Op, { type: "facts" }>): string {
  if (op.facts.some(([label]) => label === "Antragsnummer") && op.facts.some(([label]) => label === APPLICATION_AMOUNTS[1])) return applicationHtml(op);
  const voucher = /^Buchungsbeleg\b/.test(op.title);
  if (!voucher) {
    return `<div class="facts-page"><h1>${esc(op.title)}</h1><p class="sub">${esc(op.subtitle)}</p>${factsGrid(op.facts)}</div>`;
  }
  return voucherHtml(op);
}

function chartHtml(op: Extract<Op, { type: "chart" }>): string {
  const max = Math.max(1, op.marker ?? 0, ...op.rows.map((row) => row.value));
  const markerPct = op.marker != null ? (op.marker / max) * 100 : null;
  const rows = op.rows.map((row) => {
    const over = op.marker != null && row.value > op.marker;
    const width = Math.max(0, (row.value / max) * 100);
    return `<div class="lbl">${esc(row.label)}</div><div class="track"><span class="fill${over ? " over" : ""}" style="width:${width.toFixed(2)}%"></span>${markerPct != null ? `<span class="marker" style="left:${markerPct.toFixed(2)}%"></span>` : ""}</div><div class="val${over ? " over" : ""}">${esc(row.display)}</div>`;
  }).join("");
  return `<div class="chart"><h1>${esc(op.title)}</h1><p class="sub">${esc(op.subtitle)}</p><div class="bars">${rows}</div><div class="legend"><span><i style="background:${PDF_COLORS.brand}"></i>Wert</span>${op.marker != null ? `<span><i style="background:${PDF_COLORS.danger}"></i>über der Markierung</span><span><i style="border-left:.75pt dashed ${PDF_COLORS.secondary};width:1pt"></i>Markierung (Zeitanteil)</span>` : ""}</div></div>`;
}

export class ReportPdf {
  private ops: Op[] = [];
  private importedBytes = 0;
  private constructor(readonly title: string) {}

  static async create(title: string) {
    return new ReportPdf(title);
  }

  bookmark(title: string, level = 0) {
    this.ops.push({ type: "bookmark", title, level });
  }

  cover(title: string, subtitle: string, lines: string[] = [], level = 0) {
    this.ops.push({ type: "cover", title, subtitle, lines, level });
  }

  async facts(title: string, subtitle: string, facts: [string, string][], level = 1) {
    this.ops.push({ type: "facts", title, subtitle, facts, level });
  }

  async table(table: Table) {
    this.ops.push({ type: "table", table });
  }

  async append(bytes: Uint8Array, title: string | null, level = 2) {
    this.importedBytes += bytes.length;
    if (this.importedBytes > MAX_IMPORT_BYTES) throw new Error("Die Unterlagen überschreiten 300 MB. Bitte einen kleineren Zeitraum auswählen.");
    this.ops.push({ type: "append", bytes, title, level });
  }

  async image(bytes: Uint8Array, mime: string, title: string) {
    this.ops.push({ type: "image", bytes, mime, title });
  }

  chart(title: string, subtitle: string, rows: ChartRow[], marker?: number) {
    if (!rows.length) return;
    this.ops.push({ type: "chart", title, subtitle, rows, marker });
  }

  async finish(): Promise<Buffer> {
    if (!this.ops.some((op) => op.type !== "bookmark")) this.cover("Keine Einträge", "Für diese Auswahl sind keine Unterlagen vorhanden.");
    if (process.env.PDF_RENDERER === "legacy") return this.legacy();
    try {
      return await this.render();
    } catch (error) {
      if (!(error instanceof PdfRendererUnavailable)) throw error;
      console.warn(`[pdf] Report: ${error.message} — verwende pdf-lib-Fallback.`);
      return this.legacy();
    }
  }

  /** Replays the recorded building blocks on the previous pdf-lib renderer. */
  private async legacy(): Promise<Buffer> {
    const doc = await LegacyReportPdf.create(this.title);
    for (const op of this.ops) {
      if (op.type === "bookmark") doc.bookmark(op.title, op.level);
      else if (op.type === "cover") doc.cover(op.title, op.subtitle, op.lines, op.level);
      else if (op.type === "facts") await doc.facts(op.title, op.subtitle, op.facts, op.level);
      else if (op.type === "table") await doc.table(op.table);
      else if (op.type === "append") await doc.append(op.bytes, op.title, op.level);
      else if (op.type === "image") await doc.image(op.bytes, op.mime, op.title);
      else doc.chart(op.title, op.subtitle, op.rows, op.marker);
    }
    return doc.finish();
  }

  private async render(): Promise<Buffer> {
    const out = await PDFDocument.create();
    const marks: Bookmark[] = [];
    const generated = new Set<number>();
    let coverCount = 0;
    const page = (html: string) => htmlDocument({ title: this.title, css: REPORT_CSS, body: html });
    const addPages = async (bytes: Uint8Array, stamp: boolean) => {
      const source = await PDFDocument.load(bytes);
      if (out.getPageCount() + source.getPageCount() > MAX_PAGES) throw new Error("Der Report überschreitet 2.500 Seiten. Bitte einen kleineren Zeitraum auswählen.");
      const start = out.getPageCount();
      for (const copied of await out.copyPages(source, source.getPageIndices())) out.addPage(copied);
      if (stamp) for (let i = start; i < out.getPageCount(); i++) generated.add(i);
      return start;
    };

    for (const [opIndex, op] of this.ops.entries()) {
      const at = out.getPageCount();
      if (op.type === "bookmark") {
        marks.push({ title: op.title, level: op.level, page: at });
      } else if (op.type === "cover") {
        marks.push({ title: op.title, level: op.level, page: at });
        await addPages(await chunkPdf(page(coverHtml(op, coverCount === 0, coverCount, coverCount === 0 ? [] : sectionContents(this.ops, opIndex)))), true);
        coverCount++;
      } else if (op.type === "facts") {
        marks.push({ title: op.title, level: op.level, page: at });
        await addPages(await chunkPdf(page(factsHtml(op))), true);
      } else if (op.type === "chart") {
        marks.push({ title: op.title, level: 1, page: at });
        await addPages(await chunkPdf(page(chartHtml(op))), true);
      } else if (op.type === "table") {
        const { body, notes } = tableHtml(op.table);
        const { format, landscape } = tablePageFormat(op.table);
        await addPages(await chunkPdf(page(body), { format, landscape, margin: { top: notes.length ? 26 : 24, right: 18, bottom: 20, left: 18 } }), true);
      } else if (op.type === "image") {
        marks.push({ title: op.title, level: 2, page: at });
        const src = `data:${op.mime === "image/png" ? "image/png" : "image/jpeg"};base64,${Buffer.from(op.bytes).toString("base64")}`;
        await addPages(await chunkPdf(page(`<figure class="image-page"><img src="${src}" alt=""><p>${esc(op.title)}</p></figure>`)), true);
      } else {
        let source: PDFDocument;
        try {
          source = await PDFDocument.load(op.bytes);
        } catch {
          throw new Error(`Die PDF-Datei „${op.title ?? "Tabelle"}“ konnte nicht gelesen werden. Bitte die Quelldatei prüfen.`);
        }
        if (out.getPageCount() + source.getPageCount() > MAX_PAGES) throw new Error("Der Report überschreitet 2.500 Seiten. Bitte einen kleineren Zeitraum auswählen.");
        if (op.title) marks.push({ title: op.title, level: op.level, page: at });
        // Flatten interactive fields on the in-memory export copy, preserving their appearance.
        const form = source.getForm();
        if (form.getFields().length) {
          try {
            form.flatten({ updateFieldAppearances: false });
          } catch {
            throw new Error(`Das PDF „${op.title ?? "Unterlage"}“ enthält nicht exportierbare Formularfelder.`);
          }
        }
        for (const copied of await out.copyPages(source, source.getPageIndices())) out.addPage(copied);
      }
    }

    // Inhaltsverzeichnis nach dem Deckblatt, sobald der Report mehrere Abschnitte hat.
    const tocEntries = marks.filter((mark) => mark.level <= 1 && mark.page > 0 && mark.page < out.getPageCount());
    let tocPages = 0;
    if (coverCount > 0 && tocEntries.length >= 3 && out.getPageCount() > 3) {
      const renderToc = (offset: number) => chunkPdf(page(`<div class="toc"><h1>Inhalt</h1><ol>${tocEntries.map((mark) => `<li class="l${mark.level}"><span class="title">${esc(mark.title)}</span><span class="dots"></span><span class="page">${mark.page + 1 + offset}</span></li>`).join("")}</ol></div>`));
      let toc = await renderToc(1);
      let count = (await PDFDocument.load(toc)).getPageCount();
      if (count !== 1) {
        toc = await renderToc(count);
        count = (await PDFDocument.load(toc)).getPageCount();
      }
      const source = await PDFDocument.load(toc);
      const copied = await out.copyPages(source, source.getPageIndices());
      copied.forEach((tocPage, i) => out.insertPage(1 + i, tocPage));
      tocPages = copied.length;
      const shifted = new Set<number>();
      for (const index of generated) shifted.add(index >= 1 ? index + tocPages : index);
      for (let i = 0; i < tocPages; i++) shifted.add(1 + i);
      generated.clear();
      for (const index of shifted) generated.add(index);
      for (const mark of marks) if (mark.page >= 1) mark.page += tocPages;
      marks.splice(marks.findIndex((mark) => mark.page > 0) === -1 ? marks.length : marks.findIndex((mark) => mark.page > 0), 0, { title: "Inhalt", level: 0, page: 1 });
    }

    const elements: RunningElements = { organization: "Orlina", documentType: this.title, footerTitle: this.title };
    await stampRunningElements(out, [...generated].sort((a, b) => a - b).map((index) => ({ index, elements })), formatDateTimeDe());

    out.setTitle(this.title);
    out.setAuthor("Orlina");
    out.setCreator("Orlina");
    out.setProducer("Orlina");
    out.setLanguage("de-DE");
    out.setSubject("Finanzen und Sitzungsunterlagen");
    this.writeOutline(out, marks);
    uniquifyFontSubsets(out);
    return Buffer.from(await out.save());
  }

  private writeOutline(doc: PDFDocument, all: Bookmark[]) {
    const pages = doc.getPages(), total = pages.length;
    const ctx = doc.context, root = ctx.register(ctx.obj({ Type: "Outlines" }));
    type Node = { ref: PDFRef; mark?: Bookmark; children: Node[] };
    const tree: Node = { ref: root, children: [] }, stack: Node[] = [tree];
    for (const mark of all.filter((m) => m.page < total)) {
      while (stack.length > 1 && (stack[stack.length - 1].mark?.level ?? -1) >= mark.level) stack.pop();
      const node: Node = { ref: ctx.nextRef(), mark, children: [] };
      stack[stack.length - 1].children.push(node);
      stack.push(node);
    }
    const write = (parent: Node) => {
      parent.children.forEach((node, i) => {
        const dict = ctx.obj({
          Title: PDFHexString.fromText(node.mark!.title),
          Parent: parent.ref,
          Dest: [pages[node.mark!.page].ref, "Fit"],
          ...(i ? { Prev: parent.children[i - 1].ref } : {}),
          ...(i + 1 < parent.children.length ? { Next: parent.children[i + 1].ref } : {}),
          ...(node.children.length ? { First: node.children[0].ref, Last: node.children.at(-1)!.ref, Count: -node.children.length } : {}),
        });
        ctx.assign(node.ref, dict);
        write(node);
      });
    };
    write(tree);
    if (tree.children.length) {
      ctx.assign(root, ctx.obj({ Type: "Outlines", First: tree.children[0].ref, Last: tree.children.at(-1)!.ref, Count: tree.children.length }));
      doc.catalog.set(PDFName.of("Outlines"), root);
      doc.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
    }
  }
}
