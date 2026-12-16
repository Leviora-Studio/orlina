// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { PDF_COLORS } from "@/lib/pdf-render/document";

// Minimaler, abhängigkeitsfreier XLSX-Writer: mehrere Blätter, Spaltenbreiten,
// fette Kopfzeile im App-Tabellenkopf-Ton, Euro-Format, sowie hervorgehobene
// Abschnitts- (Papierfläche) und Summenzeilen (fett, Oberlinie, Doppellinie). Eigener Code → im Standalone-Build immer
// mitgebündelt.

export type XlsxCell = string | number | null;
export type XlsxRowStyle = "section" | "total" | "top" | "sub";
export type XlsxRow = { cells: XlsxCell[]; style?: XlsxRowStyle };
export type XlsxColumn = { header: string; money?: boolean; date?: "date"|"datetime"; width?: number };
export type XlsxSheet = {
  name: string;
  columns: XlsxColumn[];
  rows: XlsxRow[];
  protected?: boolean;
};

// --- CRC32 ------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function esc(s: string): string {
  return (
    s
      // In XML 1.0 illegale C0-Steuerzeichen (außer Tab 0x09, LF 0x0A, CR 0x0D)
      // entfernen, sonst lehnt Excel die erzeugte XLSX als beschädigt ab.
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
  );
}

function colRef(c: number): string {
  let s = "";
  let n = c + 1;
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function sheetName(name: string, i: number): string {
  return name.replace(/[[\]:*?/\\]/g, " ").slice(0, 31) || `Tabelle${i + 1}`;
}

// cellXfs-Indizes: 0 default | 1 Kopfzeile (fett, App-Tabellenkopf #F1F0EC,
// Schrift sekundär, Linie unten) | 2 Geld | 3 Abschnitt-Text | 4 Abschnitt-Geld
// | 5 Summe-Text | 6 Summe-Geld | 7 Oberpunkt-Text | 8 Oberpunkt-Geld
// | 9 Datum | 10 Datum+Zeit. „sub" (Unterpunkt) = normal (Einrückung im Titel).
// Farben = App-Tokens (lib/pdf-render/document.ts, PDF_COLORS).
function cellStyle(
  isHeader: boolean,
  rowStyle: XlsxRowStyle | undefined,
  money: boolean,
): number {
  if (isHeader) return 1;
  if (rowStyle === "section") return money ? 4 : 3;
  if (rowStyle === "total") return money ? 6 : 5;
  if (rowStyle === "top") return money ? 8 : 7;
  return money ? 2 : 0;
}

function colsXml(columns: XlsxColumn[]): string {
  const cols = columns
    .map((c, i) =>
      c.width != null
        ? `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`
        : "",
    )
    .join("");
  return cols ? `<cols>${cols}</cols>` : "";
}

type PasswordVerifier={hashValue:string;saltValue:string;spinCount:number};
/**
 * OOXML SHA-512 password verifier. The random export password is never persisted.
 * The 100,000 iterations yield to the event loop regularly so exports never stall other requests.
 */
async function passwordVerifier(password:Buffer):Promise<PasswordVerifier>{
  const salt=randomBytes(16),spinCount=100000,iterator=Buffer.alloc(4);
  let key=createHash("sha512").update(salt).update(password).digest();
  for(let i=0;i<spinCount;i++){
    if(i>0&&i%5000===0)await new Promise<void>(resolve=>setImmediate(resolve));
    iterator.writeUInt32LE(i);key=createHash("sha512").update(key).update(iterator).digest();
  }
  return {hashValue:key.toString("base64"),saltValue:salt.toString("base64"),spinCount};
}
function sheetXml(sheet: XlsxSheet, verifier?:PasswordVerifier): string {
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    `<dimension ref="A1:${colRef(Math.max(0,sheet.columns.length-1))}${sheet.rows.length+1}"/>`,
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
    colsXml(sheet.columns),
    "<sheetData>",
  ];
  const allRows: XlsxRow[] = [
    { cells: sheet.columns.map((c) => c.header) },
    ...sheet.rows,
  ];
  allRows.forEach((row, ri) => {
    const rnum = ri + 1;
    const isHeader = ri === 0;
    // Abschnitts-/Summenzeilen füllen alle Spalten (auch leere), damit
    // Hintergrund/Linie durchgehend wirken.
    const fillEmpty =
      isHeader ||
      row.style === "section" ||
      row.style === "total" ||
      row.style === "top";
    const lineCount=Math.max(1,...row.cells.map((value,index)=>String(value??"").split(/\r?\n/).reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/Math.max(8,(sheet.columns[index]?.width??16)-2))),0)));
    const height=isHeader?30:Math.min(409,Math.max(20,lineCount*15+5));
    out.push(`<row r="${rnum}" ht="${height}" customHeight="1">`);
    sheet.columns.forEach((col, ci) => {
      const v = row.cells[ci];
      const ref = colRef(ci) + rnum;
      const s = !isHeader && col.date ? col.date === "datetime" ? 10 : 9 : cellStyle(isHeader, row.style, !!col.money);
      const sAttr = s ? ` s="${s}"` : "";
      if (v == null || v === "") {
        if (fillEmpty && s) out.push(`<c r="${ref}"${sAttr}/>`);
        return;
      }
      if (typeof v === "number" && Number.isFinite(v)) {
        out.push(`<c r="${ref}"${sAttr}><v>${v}</v></c>`);
      } else {
        out.push(
          `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(String(v))}</t></is></c>`,
        );
      }
    });
    out.push("</row>");
  });
  out.push("</sheetData>");
  if(verifier)out.push(`<sheetProtection sheet="1" objects="1" scenarios="1" formatCells="1" formatColumns="1" formatRows="1" insertColumns="1" insertRows="1" insertHyperlinks="1" deleteColumns="1" deleteRows="1" selectLockedCells="0" selectUnlockedCells="0" sort="0" autoFilter="0" pivotTables="1" algorithmName="SHA-512" hashValue="${verifier.hashValue}" saltValue="${verifier.saltValue}" spinCount="${verifier.spinCount}"/>`);
  out.push(`<autoFilter ref="A1:${colRef(Math.max(0,sheet.columns.length-1))}${sheet.rows.length+1}"/>`);
  out.push("</worksheet>");
  return out.join("");
}

/** App-Tokens als Excel-ARGB-Werte (ohne „#“), abgeleitet aus PDF_COLORS. */
const token = (key: keyof typeof PDF_COLORS) => PDF_COLORS[key].slice(1).toUpperCase();
const XLSX_COLORS = {
  ink: token("ink"),
  secondary: token("secondary"),
  head: token("head"),
  paper: token("paper"),
  fill: token("fill"),
  hairline: token("hairline"),
  rule: token("rule"),
  strong: token("strong"),
};
/** Vollständiges border-Element (left, right, top, bottom, diagonal in Schemareihenfolge); sonst zeichnen manche Betrachter Standardränder. */
const xlsxBorder = (bottomHex: string, bottom = `<bottom style="thin"><color rgb="FF${bottomHex}"/></bottom>`, top = "<top/>") => `<border><left/><right/>${top}${bottom}<diagonal/></border>`;
const solidFill = (hex: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${hex}"/><bgColor rgb="FF${hex}"/></patternFill></fill>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd.mm.yyyy"/><numFmt numFmtId="166" formatCode="dd.mm.yyyy hh:mm"/></numFmts>
<fonts count="3"><font><sz val="11"/><color rgb="FF${XLSX_COLORS.ink}"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF${XLSX_COLORS.ink}"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF${XLSX_COLORS.secondary}"/><name val="Calibri"/></font></fonts>
<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${solidFill(XLSX_COLORS.paper)}${solidFill(XLSX_COLORS.fill)}${solidFill(XLSX_COLORS.head)}</fills>
<borders count="5"><border><left/><right/><top/><bottom/><diagonal/></border>${xlsxBorder("", `<bottom style="double"><color rgb="FF${XLSX_COLORS.ink}"/></bottom>`, `<top style="thin"><color rgb="FF${XLSX_COLORS.ink}"/></top>`)}${xlsxBorder(XLSX_COLORS.hairline)}${xlsxBorder(XLSX_COLORS.rule)}${xlsxBorder(XLSX_COLORS.strong)}</borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="11">
<xf/>
<xf fontId="2" fillId="4" borderId="3" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" applyNumberFormat="1"/>
<xf fontId="1" fillId="2" borderId="4" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="2" borderId="4" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf fontId="1" borderId="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" borderId="1" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf fontId="1" fillId="3" borderId="2" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="1" fillId="3" borderId="2" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="165" applyNumberFormat="1"/>
<xf numFmtId="166" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function zip(files: { name: string; data: Buffer }[]): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const crc = crc32(f.data);
    const comp = deflateRawSync(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

export async function buildXlsx(sheets: XlsxSheet[]): Promise<Uint8Array> {
  const files: { name: string; data: Buffer }[] = [];
  const add = (name: string, content: string) =>
    files.push({ name, data: Buffer.from(content, "utf8") });

  const locked=sheets.some(sheet=>sheet.protected);
  // 24 random bytes encode to exactly 32 base64url characters for each export.
  const password=locked?Buffer.from(randomBytes(24).toString("base64url"),"utf16le"):null;
  let structure="";
  try{
    // One verifier (same password and salt) protects every sheet and the workbook structure.
    const verifier=password?await passwordVerifier(password):undefined;
    sheets.forEach((sheet,index)=>add(`xl/worksheets/sheet${index+1}.xml`,sheetXml(sheet,sheet.protected?verifier:undefined)));
    if(verifier){structure=`<workbookProtection lockStructure="1" workbookAlgorithmName="SHA-512" workbookHashValue="${verifier.hashValue}" workbookSaltValue="${verifier.saltValue}" workbookSpinCount="${verifier.spinCount}"/>`;}
  }finally{password?.fill(0);}
  add("xl/styles.xml", STYLES_XML.replace(/<xf([^/>]*)\/>/g, '<xf$1 applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'));

  const sheetTags = sheets
    .map(
      (s, i) =>
        `<sheet name="${esc(sheetName(s.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  add(
    "xl/workbook.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${structure}<bookViews><workbookView/></bookViews><sheets>${sheetTags}</sheets></workbook>`,
  );

  const rels =
    sheets
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
      )
      .join("") +
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`;
  add(
    "xl/_rels/workbook.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`,
  );

  add(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  );

  const overrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");
  add(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}</Types>`,
  );

  return zip(files);
}
