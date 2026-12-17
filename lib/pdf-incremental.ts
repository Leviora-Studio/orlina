// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";

export function documentHasSignatures(doc: PDFDocument): boolean {
  return doc.context.enumerateIndirectObjects().some(([, value]) => value instanceof PDFDict
    && (value.get(PDFName.of("Type")) === PDFName.of("Sig") || value.has(PDFName.of("ByteRange")))
    && value.has(PDFName.of("Contents")));
}

/** Append changed objects without rewriting bytes covered by existing signatures. */
export async function appendPdfRevision(pdf: Buffer, mutate: (doc: PDFDocument) => Promise<void>): Promise<Buffer> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  if (doc.isEncrypted) throw new Error("Verschlüsselte PDFs können nicht inkrementell signiert werden.");
  const before = new Map(doc.context.enumerateIndirectObjects().map(([ref, value]) => [ref.toString(), value.toString()]));
  const signedObjects = new Set(doc.context.enumerateIndirectObjects().filter(([, value]) =>
    value instanceof PDFDict && value.has(PDFName.of("ByteRange")) && value.has(PDFName.of("Contents"))).map(([ref]) => ref.toString()));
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
  const sizeOf = (text: string) => { const size = /\/Size\s+(\d+)/.exec(text); return size ? Number(size[1]) : 0; };
  const section = read(offset);
  if (/^xref\b/.test(section)) {
    const trailer = pdf.indexOf("trailer", offset, "latin1");
    return { offset, kind: "table", size: trailer < 0 ? 0 : sizeOf(read(trailer).split(">>")[0]) };
  }
  // Wörterbuch bis zum Schlüsselwort „stream" (verschachtelte DecodeParms erlaubt).
  const end = section.search(/>>\s*stream\b/);
  const header = /^\d+\s+\d+\s+obj\s*<</.test(section) && end > 0 ? section.slice(0, end) : "";
  if (/\/Type\s*\/XRef\b/.test(header)) return { offset, kind: "stream", size: sizeOf(header) };
  throw new Error("Die PDF-Querverweistabelle ist nicht lesbar.");
}
