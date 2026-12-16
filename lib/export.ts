// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { withPdfFallback } from "@/lib/pdf-render/chromium";
import { chunkPdf, stampRunningElements, uniquifyFontSubsets } from "@/lib/pdf-render/compose";
import { PDF_COLORS, esc, formatDateTimeDe, htmlDocument, pdfRgb } from "@/lib/pdf-render/document";
import { buildXlsx } from "@/lib/xlsx";

export type Cell = string | number | null;
// section/total = Trenn-/Summenzeilen; top = Oberpunkt (Block-Kopf),
// sub = Unterpunkt (im Block). top+sub bilden im PDF eine Box.
export type RowStyle = "section" | "total" | "top" | "sub";
/** Eine Zeile: entweder nur Zellen oder Zellen + Stil. */
export type Row = Cell[] | { cells: Cell[]; style?: RowStyle };

export type Column = {
  key?: string;
  date?: "date" | "datetime";
  header: string;
  /** Relatives Breitengewicht (PDF) bzw. abgeleitete Spaltenbreite (Excel). */
  width?: number;
  money?: boolean;
};

export type Table = {
  title: string;
  subtitle?: string;
  notes?: string[];
  exportedAt?: string;
  columns: Column[];
  /** Zellen: string | number | null. Money-Spalten als Zahl (in EURO). */
  rows: Row[];
};

function normRow(r: Row): { cells: Cell[]; style?: RowStyle } {
  return Array.isArray(r) ? { cells: r } : r;
}

// --- Excel (.xlsx) ----------------------------------------------------------
function excelDate(value:Cell,dateType:"date"|"datetime"):Cell{
  if(value==null||value==="")return null;
  const date=new Date(String(value));if(Number.isNaN(date.getTime()))return value;
  if(dateType==="date")return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())/86400000+25569;
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date).map(part=>[part.type,part.value]));
  return Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute),Number(parts.second))/86400000+25569;
}
export async function tablesToXlsx(tables: Table[], options:{protect?:boolean}={}): Promise<Uint8Array> {
  return await buildXlsx(
    tables.map((t) => ({
      name: t.title,
      protected:options.protect,
      columns: t.columns.map((c) => ({
        header: c.header,
        money: c.money,
        date:c.date,
        // Relatives Gewicht → Excel-Zeichenbreite.
        width: Math.min(72, Math.max(c.money ? 18 : c.date ? 22 : 12, c.header.length + 2, Math.round((c.width ?? 1.7) * 9))),
      })),
      rows: t.rows.map((r) => {const row=normRow(r);return {...row,cells:row.cells.map((value,index)=>t.columns[index]?.date?excelDate(value,t.columns[index].date!):value)};}),
    })),
  );
}

// --- PDF --------------------------------------------------------------------
function pdfSafe(s: string): string {
  return (
    s
      .replace(/[\r\n\t]/g, " ")
      .replace(/[\u2018\u2019\u201A]/g, "'")
      .replace(/[\u201C\u201D\u201E]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u2026/g, "...")
      .replace(/\u00A0/g, " ")
      // Helvetica/WinAnsi: druckbares Latin-1 + Euro behalten, Rest -> "?".
      .replace(/[^\x20-\x7E\u00A0-\u00FF\u20AC]/g, "?")
  );
}

function money(v: number): string {
  return v.toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function wrap(text: string, font: import("pdf-lib").PDFFont, size: number, width: number): string[] {
  const words = pdfSafe(text).split(/\s+/).filter(Boolean), lines:string[]=[];
  let line="";
  for (const word of words) {
    if (line && font.widthOfTextAtSize(`${line} ${word}`,size)<=width) {line+=` ${word}`;continue;}
    if (line) {lines.push(line);line="";}
    let piece="";
    for (const char of word) {if(piece&&font.widthOfTextAtSize(piece+char,size)>width){lines.push(piece);piece="";}piece+=char;}
    line=piece;
  }
  if(line)lines.push(line);
  return lines.length?lines:[""];
}

/** Fixed paper formats, readable type and a repeated document/table header. */
export async function tablesToPdf(docTitle: string, tables: Table[]): Promise<Uint8Array> {
  for (const table of tables) if (!table.columns.length) throw new Error("Mindestens eine Exportspalte ist erforderlich.");
  return withPdfFallback(() => chromiumTablesToPdf(docTitle, tables), () => legacyTablesToPdf(docTitle, tables), "Tabellenexport");
}

/** Display value of a cell (money, dates, IBAN groups), shared by both renderers. */
function cellLabel(value: Cell | undefined, column: Column): string {
  if (value == null) return "";
  if (column.money && typeof value === "number") return money(value);
  if (value && column.date) {
    const date = new Date(String(value));
    if (!Number.isNaN(date.getTime())) return column.date === "datetime"
      ? date.toLocaleString("de-DE",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Berlin"})
      : date.toLocaleDateString("de-DE",{timeZone:"Europe/Berlin"});
  }
  const text = String(value);
  if ((column.key === "iban" || column.header === "IBAN") && /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(text.replace(/\s/g,""))) return text.replace(/\s/g,"").match(/.{1,4}/g)!.join(" ");
  return text;
}

function tableFormat(columnCount: number): { format: "A4" | "A3"; landscape: boolean } {
  return columnCount > 6 ? { format: "A3", landscape: true } : columnCount > 4 ? { format: "A4", landscape: true } : { format: "A4", landscape: false };
}


/**
 * Lokale Ergänzungen zu `table.data` aus BASE_CSS: Auswahlkarte wie eine
 * App-Karte (Papierfläche, feine Linie, abgerundet) mit den Kriterien
 * nebeneinander und Detailtexte ohne Trennlinie zur eigenen Zeile. Der
 * Tabellenkopf bleibt im gemeinsamen Collapse-Modell (eckig): abgerundete
 * Kopfzellen im Separate-Modell versetzen die Kopflinie je Zelle um
 * Subpixel. Nur PDF_COLORS-Tokens.
 */
const TABLE_CSS = `
.xsel{margin-top:12pt;border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;background:${PDF_COLORS.paper};padding:8pt 11pt 9pt;break-inside:avoid}
.xsel .eyebrow{margin-bottom:5pt}
/* Nur freie Hinweise, keine Kriterien: keine eigene Karte um den Info-Hinweis (keine Karte in der Karte). */
.xsel.bare{border:0;background:none;padding:0}
.xsel.bare .callout{margin-top:0}
.xsel-grid{display:grid}
.xsel-grid>div{padding:0 11pt;border-left:.5pt solid ${PDF_COLORS.rule};min-width:0}
.xsel-grid>div:first-child{padding-left:0;border-left:0}
.xsel-grid dt{margin-bottom:1.5pt}
.xsel-grid dd{margin:0;font-size:8.5pt;line-height:1.4;color:${PDF_COLORS.ink};overflow-wrap:anywhere}
.xsel .callout{margin-top:8pt}
table.data.xtable tr.has-detail td{border-bottom:0}
table.data.xtable tr.detail td{padding:0 6pt 6pt;font-size:8pt;line-height:1.45}
table.data.xtable tr.detail .label{font-size:7.5pt;color:${PDF_COLORS.muted}}
table.data.xtable td.volltext{color:${PDF_COLORS.muted};font-style:italic}
table.data.xtable tr.sub td{color:${PDF_COLORS.secondary}}
table.data.xtable tr.sub td.num{color:${PDF_COLORS.ink}}
table.data.xtable tr.sub td.neg,table.data.xtable td.neg{color:${PDF_COLORS.danger}}
table.data.xtable tr.total td{background:${PDF_COLORS.fill}}
/* Gefüllte Zellen überlappen minimal, damit zwischen Spalten keine hellen Haarfugen entstehen. */
table.data.xtable th:not(:last-child){box-shadow:.8pt 0 0 ${PDF_COLORS.head}}
table.data.xtable tr.top td:not(:last-child),table.data.xtable tr.total td:not(:last-child){box-shadow:.8pt 0 0 ${PDF_COLORS.fill}}
table.data.xtable td.empty{padding:16pt 6pt;text-align:center;color:${PDF_COLORS.muted}}
`;

/** HTML body of one export table (DESIGN.md §9.7), shared by exports and reports. */
export function tableHtml(table: Table): { body: string; notes: { label: string; value: string }[] } {
    const weights = table.columns.map((column) => column.width ?? 1.7);
    const weightTotal = weights.reduce((sum, value) => sum + value, 0);
    const notes = (table.notes ?? []).map((note) => {
      const colon = note.indexOf(":");
      return colon > 0 && colon < 32 ? { label: note.slice(0, colon + 1), value: note.slice(colon + 1).trim() } : { label: "Hinweis:", value: note };
    });
    const rowsHtml = table.rows.map((raw) => {
      const row = normRow(raw);
      const details: { label: string; value: string }[] = [];
      const cells = table.columns.map((column, index) => {
        const value = cellLabel(row.cells[index], column);
        const share = weights[index] / weightTotal;
        if (!row.style && !column.money && !column.date && value.length > 220 && share < 0.5) {
          details.push({ label: column.header, value });
          return `<td class="volltext">Volltext unten</td>`;
        }
        const negative = column.money && typeof row.cells[index] === "number" && Number(row.cells[index]) < 0;
        const classes = [column.money || column.date ? "num" : "", column.money ? "right" : "", negative ? "neg" : "", column.key === "iban" || column.header === "IBAN" ? "mono" : ""].filter(Boolean).join(" ");
        return `<td${classes ? ` class="${classes}"` : ""}>${esc(negative ? value.replace("-", "−") : value)}</td>`;
      }).join("");
      const detailRows = details.map((detail) => `<tr class="detail"><td colspan="${table.columns.length}"><span class="label">${esc(detail.label)}:</span> ${esc(detail.value)}</td></tr>`).join("");
      const rowClasses = [row.style ?? "", details.length ? "has-detail" : ""].filter(Boolean).join(" ");
      return `<tr${rowClasses ? ` class="${rowClasses}"` : ""}>${cells}</tr>${detailRows}`;
    }).join("");
    // Auswahlkriterien nebeneinander (Filter · Sortierung · Zeilen · Spalten),
    // freie Hinweise darunter als Info-Hinweis. Reihenfolge und Texte bleiben.
    const criteria = notes.filter((note) => note.label !== "Hinweis:");
    const hints = notes.filter((note) => note.label === "Hinweis:");
    // Jede Spalte ist mindestens so breit wie ihr längstes Wort (geschätzt,
    // höchstens 130 pt), damit Wörter wie „Originalreihenfolge“ nicht mitten
    // im Wort umbrechen; reicht die Kartenbreite nicht, wird anteilig verkleinert.
    const longestWord = (text: string) => Math.max(0, ...text.split(/\s+/).map((word) => word.length));
    const { format, landscape } = tableFormat(table.columns.length);
    const contentWidth = (format === "A3" ? 1190.55 : landscape ? 841.89 : 595.28) - 2 * 51 - 23 - (22 * criteria.length - 11);
    const minimums = criteria.map((note) => Math.min(130, Math.max(longestWord(note.value) * 5.2, longestWord(note.label) * 4.6)));
    const shrink = Math.min(1, contentWidth / Math.max(1, minimums.reduce((sum, value) => sum + value, 0)));
    const tracks = criteria.map((note, index) => `minmax(${(minimums[index] * shrink).toFixed(1)}pt,${Math.min(4, Math.max(1, note.value.length / 28)).toFixed(2)}fr)`).join(" ");
    const selection = notes.length
      ? `<div class="xsel${criteria.length ? "" : " bare"}"><p class="eyebrow">EXPORTAUSWAHL</p>${criteria.length ? `<dl class="xsel-grid" style="grid-template-columns:${tracks}">${criteria.map((note) => `<div><dt class="label">${esc(note.label)}</dt><dd>${esc(note.value)}</dd></div>`).join("")}</dl>` : ""}${hints.map((note) => `<div class="callout info"><strong>${esc(note.label)}</strong> ${esc(note.value)}</div>`).join("")}</div>`
      : "";
    const body = `<style>${TABLE_CSS}</style>
      <h1>${esc(table.title)}</h1>
      ${table.subtitle ? `<p class="lede" style="margin-top:2pt">${esc(table.subtitle)}</p>` : ""}
      ${selection}
      <table class="data xtable" style="margin-top:14pt;font-size:${table.columns.length > 6 ? 8 : 8.5}pt">
        <colgroup>${weights.map((weight) => `<col style="width:${((weight / weightTotal) * 100).toFixed(2)}%">`).join("")}</colgroup>
        <thead><tr>${table.columns.map((column) => `<th${column.money ? ' class="right"' : ""}>${esc(column.header)}</th>`).join("")}</tr></thead>
        <tbody>${rowsHtml || `<tr><td colspan="${table.columns.length}" class="empty">Keine passenden Einträge vorhanden.</td></tr>`}</tbody>
      </table>`;
  return { body, notes };
}

export function tablePageFormat(table: Table) {
  return tableFormat(table.columns.length);
}

/** DESIGN.md §9.7: HTML table, repeated head, Exportauswahl, page numbers. */
async function chromiumTablesToPdf(docTitle: string, tables: Table[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const stamps: { index: number; elements: import("@/lib/pdf-render/compose").RunningElements }[] = [];
  let createdAt = formatDateTimeDe();
  for (const table of tables) {
    if (table.exportedAt) createdAt = table.exportedAt;
    const { format, landscape } = tableFormat(table.columns.length);
    const { body, notes } = tableHtml(table);
    // Die zweite Kopfzeile (Exportauswahl) braucht 6 mm; auf der ersten Seite steht die Auswahl bereits
    // in der Auswahlkarte, dort entfällt sie und der Inhalt rückt um diesen Raum nach oben.
    const lift = notes.length ? `<style>@page:first{margin-top:24mm}</style>${body}` : body;
    const bytes = await chunkPdf(htmlDocument({ title: table.title, body: lift }), { format, landscape, margin: { top: notes.length ? 30 : 24, right: 18, bottom: 20, left: 18 } });
    const part = await PDFDocument.load(bytes);
    const offset = out.getPageCount();
    for (const page of await out.copyPages(part, part.getPageIndices())) out.addPage(page);
    const headerNote = notes.length ? `EXPORTAUSWAHL · ${notes.map((note) => `${note.label} ${note.value}`).join(" · ")}` : undefined;
    for (let i = 0; i < part.getPageCount(); i++) stamps.push({ index: offset + i, elements: { organization: "Orlina", documentType: docTitle, headerNote: i === 0 ? undefined : headerNote, footerTitle: table.title } });
  }
  await stampRunningElements(out, stamps, createdAt);
  uniquifyFontSubsets(out);
  out.setTitle(docTitle); out.setAuthor("Orlina"); out.setCreator("Orlina"); out.setProducer("Orlina"); out.setLanguage("de-DE");
  return out.save();
}

/** Bisheriger pdf-lib-Generator: Fallback, wenn Chromium nicht verfügbar ist. */
async function legacyTablesToPdf(docTitle: string, tables: Table[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(docTitle));doc.setProducer("Orlina");doc.setCreator("Orlina");doc.setLanguage("de-DE");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // Dieselben App-Tokens wie der Chromium-Weg (PDF_COLORS): warme Tinte,
  // Steinlinien, Papierflächen, Royal Cobalt nur als kleiner Akzent.
  const ink = rgb(...pdfRgb("ink")), secondary = rgb(...pdfRgb("secondary")), muted = rgb(...pdfRgb("muted")), brand = rgb(...pdfRgb("brand"));
  const rule = rgb(...pdfRgb("rule")), hairline = rgb(...pdfRgb("hairline")), strong = rgb(...pdfRgb("strong"));
  const paper = rgb(...pdfRgb("paper")), fill = rgb(...pdfRgb("fill")), head = rgb(...pdfRgb("head")), danger = rgb(...pdfRgb("danger"));
  const brandInk = rgb(...pdfRgb("brandInk"));
  /** Abgerundetes Rechteck wie die App-Karten (rounded-xl ≈ 6 pt im Druck). */
  const roundedRect = (target: import("pdf-lib").PDFPage, x: number, y: number, w: number, h: number, r: number, options: { color?: import("pdf-lib").RGB; borderColor?: import("pdf-lib").RGB; borderWidth?: number; top?: boolean }) => {
    const rr = Math.min(r, w / 2, h / 2), bottomR = options.top ? 0 : rr;
    // drawSvgPath: Ursprung oben links, y wächst nach unten.
    const path = `M ${rr} 0 H ${w - rr} Q ${w} 0 ${w} ${rr} V ${h - bottomR} Q ${w} ${h} ${w - bottomR} ${h} H ${bottomR} Q 0 ${h} 0 ${h - bottomR} V ${rr} Q 0 0 ${rr} 0 Z`;
    target.drawSvgPath(path, { x, y: y + h, color: options.color, borderColor: options.borderColor, borderWidth: options.borderWidth });
  };
  // 18 mm Rand wie alle pdf-lib-Ausweichdokumente; Fußzeile auf derselben Höhe wie im Report-Ausweichweg.
  const margin = 51, bottom = 62, padding = 9;
  const footerTitles: string[] = [];

  for (const table of tables) {
    if (!table.columns.length) throw new Error("Mindestens eine Exportspalte ist erforderlich.");
    // Wide accounting tables use A3 landscape instead of an arbitrary oversized page.
    const [width,height] = table.columns.length > 6 ? [1190.55,841.89] : table.columns.length > 4 ? [841.89,595.28] : [595.28,841.89];
    const inner = width - 2 * margin, size = table.columns.length > 6 ? 9 : 10;
    const leading = size + 4, headerSize = 8.5;
    const rowLabel = (value: Cell | undefined, column: Column) => {
      if (value == null) return "";
      if (column.money && typeof value === "number") return money(value);
      if (value && column.date) {
        const date = new Date(String(value));
        if (!Number.isNaN(date.getTime())) return column.date === "datetime"
          ? date.toLocaleString("de-DE",{dateStyle:"medium",timeStyle:"short",timeZone:"Europe/Berlin"})
          : date.toLocaleDateString("de-DE",{timeZone:"Europe/Berlin"});
      }
      const text = String(value);
      if ((column.key === "iban" || column.header === "IBAN") && /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(text.replace(/\s/g,""))) return text.replace(/\s/g,"").match(/.{1,4}/g)!.join(" ");
      return text;
    };
    const displayRows = table.rows.map(raw=>table.columns.map((column,index)=>rowLabel(normRow(raw).cells[index],column)));
    const minimums = table.columns.map((column,index) => Math.max(
      42,
      ...pdfSafe(column.header).split(/\s+/).map(word=>bold.widthOfTextAtSize(word,headerSize)+2*padding),
      column.date ? column.date === "datetime" ? 96 : 74 : 0,
      // Gruppierte IBANs bleiben möglichst einzeilig (wie im Chromium-Weg).
      column.key === "iban" || column.header === "IBAN" ? Math.min(180,displayRows.reduce((widest,cells)=>Math.max(widest,font.widthOfTextAtSize(pdfSafe(cells[index]),size)+2*padding),110)) : 0,
      // Avoid splitting ordinary names into an almost complete word plus one letter.
      Math.min(140,displayRows.reduce((widest,cells)=>cells[index].split(/\s+/).reduce((max,word)=>Math.max(max,font.widthOfTextAtSize(pdfSafe(word),size)+2*padding),widest),0)),
      column.money ? displayRows.reduce((widest,cells)=>Math.max(widest,bold.widthOfTextAtSize(pdfSafe(cells[index]),size)+2*padding),64) : 0,
    ));
    const minimumTotal = minimums.reduce((sum,value)=>sum+value,0);
    const weights = table.columns.map(column=>column.width??1.7), weightTotal = weights.reduce((sum,value)=>sum+value,0);
    const widths = minimums.map((minimum,index)=>minimumTotal<=inner ? minimum+(inner-minimumTotal)*weights[index]/weightTotal : minimum/minimumTotal*inner);
    const positions: number[] = [];let left=margin;
    for (const cellWidth of widths) {positions.push(left);left+=cellWidth;}
    const headers = table.columns.map((column,index)=>wrap(column.header,bold,headerSize,widths[index]-2*padding));
    const headerHeight = Math.max(...headers.map(lines=>lines.length))*11.5+18;
    const notes = table.notes??[];
    const noteRows = notes.map(note=>{
      const colon=note.indexOf(":"), label=colon>0&&colon<32?note.slice(0,colon+1):"Hinweis:";
      const value=label==="Hinweis:"?note:note.slice(colon+1).trim();
      return {label,lines:wrap(value,font,8.5,inner-158)};
    });
    const infoHeight = noteRows.length ? 29+noteRows.reduce((sum,note)=>sum+Math.max(1,note.lines.length)*11.5+5,0) : 0;
    let page: import("pdf-lib").PDFPage, y=0, bodyTop=0;
    function newPage() {
      page=doc.addPage([width,height]);footerTitles.push(table.title);
      let top=height-margin;
      // Laufende Kopfzeile wie im Report-Ausweichweg: „Orlina“ fett links, Dokumentart gedämpft rechts, Linie darunter.
      page.drawText("Orlina",{x:margin,y:top,size:10,font:bold,color:ink});
      const kind=`FINANZEN${table.exportedAt?`  ·  Erstellt am ${table.exportedAt}`:""}`;
      page.drawText(pdfSafe(kind),{x:width-margin-font.widthOfTextAtSize(pdfSafe(kind),7.5),y:top,size:7.5,font,color:muted});
      page.drawLine({start:{x:margin,y:top-10},end:{x:width-margin,y:top-10},thickness:.5,color:rule});
      top-=40;
      for(const line of wrap(table.title,bold,20,inner)) {page.drawText(line,{x:margin,y:top,size:20,font:bold,color:ink});top-=25;}
      if(table.subtitle) for(const line of wrap(table.subtitle,font,10,inner)) {page.drawText(line,{x:margin,y:top-1,size:10,font,color:secondary});top-=14;}
      top-=13;
      if(noteRows.length) {
        roundedRect(page,margin,top-infoHeight,inner,infoHeight,6,{color:paper,borderColor:hairline,borderWidth:.5});
        page.drawText("EXPORTAUSWAHL",{x:margin+12,y:top-16,size:7,font:bold,color:secondary});
        let noteY=top-33;
        for(const note of noteRows) {
          const hint=note.label==="Hinweis:";
          page.drawText(pdfSafe(note.label),{x:margin+12,y:noteY,size:8.5,font:hint?bold:font,color:hint?brand:muted});
          for(const line of note.lines) {page.drawText(line,{x:margin+140,y:noteY,size:8.5,font,color:hint?brandInk:ink});noteY-=11.5;}
          noteY-=5;
        }
        top-=infoHeight+20;
      }
      // Tabellenkopf wie in der App: helle warme Fläche, oben abgerundet, feine Linie unten.
      roundedRect(page,margin,top-headerHeight,inner,headerHeight,5,{color:head,top:true});
      page.drawLine({start:{x:margin,y:top-headerHeight},end:{x:width-margin,y:top-headerHeight},thickness:.5,color:rule});
      headers.forEach((lines,index)=>lines.forEach((line,lineIndex)=>{
        const x=table.columns[index].money?positions[index]+widths[index]-padding-bold.widthOfTextAtSize(line,headerSize):positions[index]+padding;
        page.drawText(line,{x,y:top-17-lineIndex*11.5,size:headerSize,font:bold,color:secondary});
      }));
      y=top-headerHeight;bodyTop=y;
      if(y<bottom+64) throw new Error("Die Exportauswahl enthält zu viele Hinweise. Bitte weniger Filter verwenden.");
    }
    newPage();
    type Prepared = {cells:Cell[];style?:RowStyle;lines:string[][];details:{label:string;lines:string[]}[];height:number;font:import("pdf-lib").PDFFont};
    const prepared: Prepared[] = table.rows.map((raw,rowIndex)=>{
      const row=normRow(raw),bodyFont=row.style&&row.style!=="sub"?bold:font;
      const details: Prepared["details"] = [];
      const lines=table.columns.map((column,index)=>{
        const value=displayRows[rowIndex][index];
        let wrapped=wrap(value,column.money?bold:bodyFont,size,widths[index]-2*padding-(row.style==="sub"&&index===1?12:0));
        if((column.key==="iban"||column.header==="IBAN")&&wrapped.length>1) {
          const groups=value.split(" "),perLine=Math.ceil(groups.length/wrapped.length),balanced:string[]=[];
          for(let i=0;i<groups.length;i+=perLine) balanced.push(groups.slice(i,i+perLine).join(" "));
          if(balanced.every(line=>bodyFont.widthOfTextAtSize(pdfSafe(line),size)<=widths[index]-2*padding)) wrapped=balanced;
        }
        if(!row.style&&!column.money&&!column.date&&wrapped.length>5&&widths[index]<inner*.5) {
          details.push({label:column.header,lines:wrap(value,font,size,inner-2*padding)});
          return wrap("Volltext unten",font,size,widths[index]-2*padding);
        }
        return wrapped;
      });
      return {...row,lines,details,font:bodyFont,height:Math.max(1,...lines.map(cell=>cell.length))*leading+18+details.reduce((sum,detail)=>sum+detail.lines.length*leading+29,0)};
    });
    if(!prepared.length) {
      const empty="Keine passenden Einträge vorhanden.";
      page!.drawText(empty,{x:margin+(inner-font.widthOfTextAtSize(empty,size))/2,y:y-30,size,font,color:muted});
      page!.drawLine({start:{x:margin,y:y-48},end:{x:width-margin,y:y-48},thickness:.5,color:hairline});
    }
    for(const [index,row] of prepared.entries()) {
      const freshCapacity=bodyTop-bottom;
      // Keep ordinary rows and section headings with their following position together.
      const following=prepared[index+1];
      const keepHeight=row.height+(row.style==="section"&&following?Math.min(following.height,freshCapacity-row.height):0);
      if(keepHeight<=freshCapacity&&y-keepHeight<bottom&&y<bodyTop) newPage();
      let offset=0;
      const count=Math.max(1,...row.lines.map(lines=>lines.length));
      while(offset<count) {
        if(y-bottom<leading+18) newPage();
        if(offset>0) {
          page!.drawRectangle({x:margin,y:y-19,width:inner,height:19,color:paper});
          page!.drawText("Fortsetzung der vorherigen Tabellenzeile",{x:margin+padding,y:y-12,size:7.5,font,color:muted});
          y-=19;
        }
        const take=Math.min(count-offset,Math.floor((y-bottom-18)/leading));
        if(take<1) throw new Error("Für diese Exportauswahl bleibt kein Platz für Datenzeilen.");
        const blockHeight=take*leading+18;
        // Kein Zebra: nur Ober- und Summenzeilen erhalten die dezente Fläche.
        const rowFill=row.style==="total"||row.style==="top"?fill:undefined;
        if(rowFill) page!.drawRectangle({x:margin,y:y-blockHeight,width:inner,height:blockHeight,color:rowFill});
        if(row.style==="total") page!.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:1,color:ink});
        row.lines.forEach((lines,columnIndex)=>lines.slice(offset,offset+take).forEach((line,lineIndex)=>{
          const column=table.columns[columnIndex],cellFont=row.font;
          const indent=row.style==="sub"&&columnIndex===1?12:0;
          const x=column.money?positions[columnIndex]+widths[columnIndex]-padding-cellFont.widthOfTextAtSize(line,size):positions[columnIndex]+padding+indent;
          const color=column.money&&typeof row.cells[columnIndex]==="number"&&Number(row.cells[columnIndex])<0?danger:row.style==="sub"&&!column.money?secondary:ink;
          page!.drawText(line,{x,y:y-padding-size-lineIndex*leading,size,font:cellFont,color});
        }));
        y-=blockHeight;offset+=take;
        if(row.style==="total") {
          // Buchhalterischer Abschluss: doppelte Linie unter der Summe.
          page!.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:.75,color:ink});
          page!.drawLine({start:{x:margin,y:y-2},end:{x:width-margin,y:y-2},thickness:.75,color:ink});
        } else if(!(row.details.length&&offset>=count)) page!.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:row.style==="section"?.75:.5,color:row.style==="section"?strong:hairline});
        if(offset<count) newPage();
      }
      // Long prose gets full line width immediately below its own entry.
      // This retains the complete value without an excessively tall narrow cell.
      for(const detail of row.details) {
        let offset=0;
        while(offset<detail.lines.length) {
          if(y-bottom<leading+29) newPage();
          const take=Math.min(detail.lines.length-offset,Math.floor((y-bottom-29)/leading));
          const blockHeight=take*leading+29;
          page!.drawText(pdfSafe(`${detail.label}${offset?" (Fortsetzung)":""}`),{x:margin+padding,y:y-13,size:8,font,color:muted});
          detail.lines.slice(offset,offset+take).forEach((line,index)=>page!.drawText(line,{x:margin+padding,y:y-28-index*leading,size,font,color:secondary}));
          y-=blockHeight;offset+=take;
          page!.drawLine({start:{x:margin,y},end:{x:width-margin,y},thickness:.5,color:hairline});
          if(offset<detail.lines.length) newPage();
        }
      }
    }
  }
  const pages=doc.getPages();
  pages.forEach((page,index)=>{
    const width=page.getWidth(),label=`Seite ${index+1} von ${pages.length}`;
    page.drawLine({start:{x:margin,y:48},end:{x:width-margin,y:48},thickness:.5,color:rule});
    page.drawText(pdfSafe(`Orlina | ${footerTitles[index]}`),{x:margin,y:30,size:8,font,color:muted});
    page.drawText(label,{x:width-margin-font.widthOfTextAtSize(label,8),y:30,size:8,font,color:muted});
  });
  return doc.save();
}
