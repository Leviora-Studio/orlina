// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from "pdf-lib";

const isSignatureDict = (value: unknown): value is PDFDict => value instanceof PDFDict
  && (value.get(PDFName.of("Type")) === PDFName.of("Sig") || value.has(PDFName.of("ByteRange")))
  && value.has(PDFName.of("Contents"));
/** Indirect signature dictionary, or a field/widget carrying a direct (inline) `/V << /Type /Sig … >>`. */
const carriesSignature = (value: unknown) => isSignatureDict(value) || (value instanceof PDFDict && isSignatureDict(value.get(PDFName.of("V"))));

export function documentHasSignatures(doc: PDFDocument): boolean {
  return doc.context.enumerateIndirectObjects().some(([, value]) => carriesSignature(value));
}

/**
 * Mindestens eine vollzogene Signatur: ein AcroForm-Signaturfeld (`/FT /Sig`), dessen `/V` nicht
 * leere `/Contents` und eine syntaktisch gültige `/ByteRange` innerhalb der Datei trägt. Ein
 * loses `/Type /Sig`-Objekt oder ein unausgefüllter Platzhalter zählt nicht.
 */
export function hasCompletedSignature(doc: PDFDocument, fileLength: number): boolean {
  const acroForm = doc.catalog.lookupMaybe(PDFName.of("AcroForm"), PDFDict);
  const fields = acroForm?.lookupMaybe(PDFName.of("Fields"), PDFArray);
  if (!fields) return false;
  const stack = [...fields.asArray()], seen = new Set<string>();
  for (let visited = 0; stack.length && visited < 10_000; visited++) {
    const entry = stack.pop()!;
    if (entry instanceof PDFRef) { if (seen.has(entry.toString())) continue; seen.add(entry.toString()); }
    const field = entry instanceof PDFRef ? doc.context.lookup(entry) : entry;
    if (!(field instanceof PDFDict)) continue;
    const kids = field.lookupMaybe(PDFName.of("Kids"), PDFArray);
    if (kids) stack.push(...kids.asArray());
    if (field.get(PDFName.of("FT")) !== PDFName.of("Sig")) continue;
    const value = field.lookup(PDFName.of("V"));
    if (!(value instanceof PDFDict)) continue;
    const contents = value.lookup(PDFName.of("Contents")), range = value.lookup(PDFName.of("ByteRange"));
    if (!(contents instanceof PDFHexString || contents instanceof PDFString) || !contents.asBytes().some(byte => byte !== 0)) continue;
    if (!(range instanceof PDFArray) || range.size() !== 4) continue;
    const [start, firstLength, second, secondLength] = range.asArray().map(item => item instanceof PDFNumber ? item.asNumber() : NaN);
    if (![start, firstLength, second, secondLength].every(Number.isSafeInteger)) continue;
    if (start !== 0 || firstLength <= 0 || second <= firstLength || secondLength < 0 || second + secondLength > fileLength) continue;
    return true;
  }
  return false;
}

/** Append changed objects without rewriting bytes covered by existing signatures. */
export async function appendPdfRevision(pdf: Buffer, mutate: (doc: PDFDocument) => Promise<void>): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  if (doc.isEncrypted) throw new Error("Verschlüsselte PDFs können nicht inkrementell signiert werden.");
  const before = new Map(doc.context.enumerateIndirectObjects().map(([ref, value]) => [ref.toString(), value.toString()]));
  const signedObjects = new Set(doc.context.enumerateIndirectObjects().filter(([, value]) => carriesSignature(value)).map(([ref]) => ref.toString()));
  const previous = previousXref(pdf);
  // pdf-lib behält Objekt-Streams und Querverweis-Streams nicht als Objekte: Neue Objekte
  // dürfen deren Nummern nicht wiederverwenden (sonst zeigen komprimierte Objekte ins Leere).
  doc.context.largestObjectNumber = Math.max(doc.context.largestObjectNumber, previous.size - 1);
  await mutate(doc);
  await doc.flush();
  const chunks: Buffer[]=[pdf,Buffer.from("\n")];let offset=pdf.length+1;
  const xref:{number:number;generation:number;offset:number}[]=[];
  for (const [ref,value] of doc.context.enumerateIndirectObjects()) {
    if(before.get(ref.toString())===value.toString())continue;
    if(signedObjects.has(ref.toString()))throw new Error("Vorhandene Signaturen dürfen nicht neu geschrieben werden.");
    const prefix=Buffer.from(`${ref.objectNumber} ${ref.generationNumber} obj\n`);
    const data=Buffer.alloc(value.sizeInBytes());value.copyBytesInto(data,0);
    const suffix=Buffer.from("\nendobj\n");xref.push({number:ref.objectNumber,generation:ref.generationNumber,offset});chunks.push(prefix,data,suffix);offset+=prefix.length+data.length+suffix.length;
  }
  if(!xref.length)return pdf;
  const start=offset;
  const info=doc.context.trailerInfo;
  const size=Math.max(doc.context.largestObjectNumber+1,previous.size);
  const trailer=`/Root ${info.Root} /Prev ${previous.offset}${info.Info?` /Info ${info.Info}`:""}${info.ID?` /ID ${info.ID}`:""}`;
  xref.sort((a,b)=>a.number-b.number);
  if(previous.kind==="table"){
    let table="xref\n";
    for(const ref of xref)table+=`${ref.number} 1\n${String(ref.offset).padStart(10,"0")} ${String(ref.generation).padStart(5,"0")} n \n`;
    table+=`trailer\n<< /Size ${size} ${trailer} >>\nstartxref\n${start}\n%%EOF\n`;
    chunks.push(Buffer.from(table));
    return Buffer.concat(chunks);
  }
  // ISO 32000-1 §7.5.8.4: Auf einen Querverweis-Stream folgt wieder ein Stream (keine Tabelle).
  if(start>0xffffffff)throw new Error("Die PDF-Datei ist für eine inkrementelle Änderung zu groß.");
  const own={number:size,generation:0,offset:start},entries=[...xref,own];
  const data=Buffer.alloc(entries.length*7);
  entries.forEach((ref,index)=>{data.writeUInt8(1,index*7);data.writeUInt32BE(ref.offset,index*7+1);data.writeUInt16BE(ref.generation,index*7+5);});
  const head=Buffer.from(`${own.number} 0 obj\n<< /Type /XRef /Size ${size+1} /W [1 4 2] /Index [${entries.map(ref=>`${ref.number} 1`).join(" ")}] ${trailer} /Length ${data.length} >>\nstream\n`);
  chunks.push(head,data,Buffer.from(`\nendstream\nendobj\nstartxref\n${start}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

/**
 * Letzter Querverweis: `startxref` nur am Dateiende (kein Treffer in Kommentaren davor),
 * Art (Tabelle oder Stream) und bisherige Größe des Vorgängers.
 */
export function previousXref(pdf: Buffer): { offset: number; kind: "table" | "stream"; size: number } {
  const tail = pdf.subarray(Math.max(0, pdf.length - 1024)).toString("latin1");
  const match = /startxref\s+(\d+)\s+%%EOF[\s\0]*$/.exec(tail);
  const offset = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= pdf.length) throw new Error("Die PDF-Querverweistabelle ist nicht lesbar.");
  const read = (from: number) => pdf.subarray(from, Math.min(pdf.length, from + 4096)).toString("latin1");
  const section = read(offset);
  if (/^xref\b/.test(section)) {
    const trailer = pdf.indexOf("trailer", offset, "latin1");
    return { offset, kind: "table", size: trailer < 0 ? 0 : topLevelSize(read(trailer)) };
  }
  // Wörterbuch bis zum Schlüsselwort „stream" (verschachtelte DecodeParms erlaubt).
  const end = section.search(/>>\s*stream\b/);
  const header = /^\d+\s+\d+\s+obj\s*<</.test(section) && end > 0 ? section.slice(0, end) : "";
  if (/\/Type\s*\/XRef\b/.test(header)) return { offset, kind: "stream", size: topLevelSize(header) };
  throw new Error("Die PDF-Querverweistabelle ist nicht lesbar.");
}

/** `/Size` des ersten (äußeren) Wörterbuchs; verschachtelte Wörterbücher davor zählen nicht. */
function topLevelSize(text: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith("<<", i)) { depth++; i++; continue; }
    if (text.startsWith(">>", i)) { if (--depth <= 0) return 0; i++; continue; }
    if (depth === 1 && text.startsWith("/Size", i)) {
      const size = /^\/Size\s+(\d+)/.exec(text.slice(i, i + 32));
      if (size) return Number(size[1]);
    }
  }
  return 0;
}
