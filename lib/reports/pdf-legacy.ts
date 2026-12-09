// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PDFDocument, PDFHexString, PDFName, StandardFonts, rgb, type PDFFont, type PDFPage, type PDFRef } from "pdf-lib";
import { tablesToPdf, type Table } from "@/lib/export";
import { formatDateTime } from "@/lib/dates";

const ink = rgb(.08,.14,.23), muted = rgb(.38,.44,.52), brand = rgb(.12,.32,.48), accent = rgb(.07,.65,.61), light = rgb(.94,.96,.98);
export const safeText = (value: string) => value.replace(/[\r\n\t]/g," ").replace(/[–—]/g,"-").replace(/[„“”]/g,'"').replace(/[’‘]/g,"'").replace(/[^\x20-\x7e\xa0-\xff€]/g,"?");
export function wrapText(value: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = []; let line = "";
  for (const word of safeText(value).split(/\s+/)) {
    if (line && font.widthOfTextAtSize(`${line} ${word}`, size) <= width) { line += ` ${word}`; continue; }
    if (line) lines.push(line); line = "";
    for (const char of word) { if (line && font.widthOfTextAtSize(line+char,size)>width) { lines.push(line); line=""; } line += char; }
  }
  if (line) lines.push(line); return lines.length ? lines : ["-"];
}
type Bookmark = { title: string; page: number; level: number };
/** Server-local composition. Original files and signed byte streams are never modified. */
export class LegacyReportPdf {
  private constructor(readonly doc: PDFDocument, readonly font: PDFFont, readonly bold: PDFFont) {}
  private marks: Bookmark[] = [];
  private generated = new Set<PDFPage>();
  private importedBytes = 0;
  static async create(title: string) { const doc=await PDFDocument.create(); doc.setTitle(title); doc.setAuthor("Orlina"); doc.setCreator("Orlina"); doc.setProducer("Orlina"); doc.setLanguage("de-DE"); doc.setSubject("Finanzen und Sitzungsunterlagen"); return new LegacyReportPdf(doc,await doc.embedFont(StandardFonts.Helvetica),await doc.embedFont(StandardFonts.HelveticaBold)); }
  bookmark(title: string, level=0) { this.marks.push({title,level,page:this.doc.getPageCount()}); }
  private page(label: string) { const p=this.doc.addPage([595.28,841.89]); this.generated.add(p); p.drawRectangle({x:0,y:829.89,width:595.28,height:12,color:brand}); p.drawText("ORLINA",{x:42,y:790,size:11,font:this.bold,color:brand}); p.drawText(safeText(label.toUpperCase()),{x:42,y:768,size:8,font:this.font,color:muted}); return p; }
  cover(title: string, subtitle: string, lines: string[]=[], level=0) {
    this.bookmark(title,level); let p=this.page("REPORT / DOKUMENTATION"), y=650;
    p.drawRectangle({x:42,y:705,width:55,height:5,color:accent});
    for(const line of wrapText(title,this.bold,32,505)){p.drawText(line,{x:42,y,size:32,font:this.bold,color:ink}); y-=40;}
    y-=12;
    for(const line of wrapText(subtitle,this.font,13,505)){p.drawText(line,{x:42,y,size:13,font:this.font,color:muted}); y-=20;}
    y-=28;
    for(const text of lines) for(const line of wrapText(text,this.font,11,475)){if(y<100){p=this.page(title);y=710;}p.drawText(line,{x:52,y,size:11,font:this.font,color:ink}); y-=18;}
  }
  async facts(title: string, subtitle: string, facts: [string,string][], level=1) {
    this.bookmark(title,level); let p=this.page("BELEG / ÜBERSICHT"), y=718;
    const heading=()=>{for(const line of wrapText(title,this.bold,25,505)){p.drawText(line,{x:42,y,size:25,font:this.bold,color:ink});y-=32;}for(const line of wrapText(subtitle,this.font,10,505)){p.drawText(line,{x:42,y,size:10,font:this.font,color:muted});y-=15;}y-=24;}; heading();
    for(const [label,value] of facts){
      const lines=wrapText(value||"-",this.font,11,335);let offset=0;
      do { const take=Math.max(1,Math.min(lines.length-offset,Math.floor((y-105)/16)));const chunk=lines.slice(offset,offset+take), labelLines=wrapText(label+(offset?" (Forts.)":""),this.bold,9,128),h=Math.max(42,chunk.length*16+18,labelLines.length*12+18);
        if(y-h<72){p=this.page(title);y=715;continue;}
        p.drawRectangle({x:42,y:y-h,width:511,height:h,color:light});
        labelLines.forEach((s,i)=>p.drawText(s,{x:54,y:y-19-i*12,size:9,font:this.bold,color:muted}));
        chunk.forEach((s,i)=>p.drawText(s,{x:200,y:y-19-i*16,size:11,font:this.font,color:ink}));y-=h+7;offset+=take;
      } while(offset<lines.length);
    }
  }
  async table(table: Table) { await this.append(await tablesToPdf(table.title,[table]),null); }
  async append(bytes: Uint8Array, title: string|null, level=2) {
    this.importedBytes+=bytes.length;
    if(this.importedBytes>300*1024*1024)throw new Error("Die Unterlagen überschreiten 300 MB. Bitte einen kleineren Zeitraum auswählen.");
    let source:PDFDocument;
    try { source=await PDFDocument.load(bytes); } catch { throw new Error(`Die PDF-Datei „${title??"Tabelle"}“ konnte nicht gelesen werden. Bitte die Quelldatei prüfen.`); }
    if(this.doc.getPageCount()+source.getPageCount()>2500)throw new Error("Der Report überschreitet 2.500 Seiten. Bitte einen kleineren Zeitraum auswählen.");
    if(title)this.bookmark(title,level);
    // Flatten interactive fields on the in-memory export copy, preserving their appearance.
    const form=source.getForm(); if(form.getFields().length) { try { form.flatten({updateFieldAppearances:false}); } catch { throw new Error(`Das PDF „${title??"Unterlage"}“ enthält nicht exportierbare Formularfelder.`); } }
    for(const page of await this.doc.copyPages(source,source.getPageIndices()))this.doc.addPage(page);
  }
  async image(bytes: Uint8Array, mime: string, title: string) {
    this.bookmark(title,2);const image=mime==="image/png"?await this.doc.embedPng(bytes):await this.doc.embedJpg(bytes); const p=this.page(title);const scale=Math.min(511/image.width,650/image.height);p.drawImage(image,{x:(595-image.width*scale)/2,y:100+(650-image.height*scale)/2,width:image.width*scale,height:image.height*scale});
  }
  chart(title:string, subtitle:string, rows:{label:string;value:number;display:string}[], marker?:number) {
    if(!rows.length)return;
    this.bookmark(title,1);
    const max=Math.max(1,marker??0,...rows.map(r=>r.value));
    for(let offset=0;offset<rows.length;offset+=11){const p=this.page("ANALYSE / DIAGRAMM");let y=715;
      for(const line of wrapText(title,this.bold,23,505)){p.drawText(line,{x:42,y,size:23,font:this.bold,color:ink});y-=29;}
      for(const line of wrapText(subtitle,this.font,10,505)){p.drawText(line,{x:42,y,size:10,font:this.font,color:muted});y-=15;}y-=22;
      for(const row of rows.slice(offset,offset+11)){
        const labelLines=wrapText(row.label,this.bold,10,355).slice(0,2);labelLines.forEach((line,i)=>p.drawText(line,{x:42,y:y-i*12,size:10,font:this.bold,color:ink}));p.drawText(safeText(row.display),{x:553-this.font.widthOfTextAtSize(safeText(row.display),10),y,size:10,font:this.font,color:brand});y-=labelLines.length*12+7;
        p.drawRectangle({x:42,y:y-9,width:511,height:10,color:light});p.drawRectangle({x:42,y:y-9,width:511*Math.max(0,row.value)/max,height:10,color:marker!=null&&row.value>marker?rgb(.8,.38,.15):accent});
        if(marker!=null)p.drawLine({start:{x:42+511*marker/max,y:y-13},end:{x:42+511*marker/max,y:y+4},thickness:1.3,color:ink});y-=28;
      }
    }
  }
  async finish() {
    if(!this.doc.getPageCount())this.cover("Keine Einträge","Für diese Auswahl sind keine Unterlagen vorhanden.");
    const pages=this.doc.getPages(), total=pages.length;
    pages.forEach((p,i)=>{if(!this.generated.has(p))return; const w=p.getWidth();p.drawLine({start:{x:42,y:48},end:{x:w-42,y:48},color:rgb(.85,.88,.91),thickness:.5});p.drawText(`Orlina | ${formatDateTime(new Date())}`,{x:42,y:30,size:8,font:this.font,color:muted});p.drawText(`${i+1} / ${total}`,{x:w-92,y:30,size:8,font:this.font,color:muted});});
    const ctx=this.doc.context, root=ctx.register(ctx.obj({Type:"Outlines"}));
    type Node={ref:PDFRef;mark?:Bookmark;children:Node[]};const tree:Node={ref:root,children:[]}, stack:Node[]=[tree];
    for(const mark of this.marks.filter(m=>m.page<total)){while(stack.length>1&&(stack[stack.length-1].mark?.level??-1)>=mark.level)stack.pop();const node:Node={ref:ctx.nextRef(),mark,children:[]};stack[stack.length-1].children.push(node);stack.push(node);}
    const write=(parent:Node)=>{parent.children.forEach((node,i)=>{const dict=ctx.obj({Title:PDFHexString.fromText(node.mark!.title),Parent:parent.ref,Dest:[pages[node.mark!.page].ref,"Fit"],...(i?{Prev:parent.children[i-1].ref}:{}),...(i+1<parent.children.length?{Next:parent.children[i+1].ref}:{}),...(node.children.length?{First:node.children[0].ref,Last:node.children.at(-1)!.ref,Count:-node.children.length}:{})});ctx.assign(node.ref,dict);write(node);});};
    write(tree);if(tree.children.length){ctx.assign(root,ctx.obj({Type:"Outlines",First:tree.children[0].ref,Last:tree.children.at(-1)!.ref,Count:tree.children.length}));this.doc.catalog.set(PDFName.of("Outlines"),root);this.doc.catalog.set(PDFName.of("PageMode"),PDFName.of("UseOutlines"));}
    return Buffer.from(await this.doc.save());
  }
}
export function pdfResponse(bytes: Uint8Array, filename:string) { return new Response(new Uint8Array(bytes),{headers:{"Content-Type":"application/pdf","Content-Disposition":`attachment; filename*=UTF-8''${encodeURIComponent(filename.replace(/[\r\n\/\\]/g,"_"))}`,"Cache-Control":"private, no-store","Vary":"Cookie","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"}}); }
