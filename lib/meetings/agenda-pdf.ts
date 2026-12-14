// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {winAnsiSafe,wrapText} from "@/lib/pdf";
import {renderPdf,withPdfFallback} from "@/lib/pdf-render/chromium";
import {esc,htmlDocument,PDF_COLORS,pdfRgb} from "@/lib/pdf-render/document";

type AgendaListTopic={number:string;title:string;parentId:number|null};

/** Intentionally accepts only the numbered titles needed by the agenda list. */
export async function renderAgendaListPdf(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  return withPdfFallback(()=>chromiumAgendaList(topics),()=>legacyRenderAgendaListPdf(topics),"Tagesordnung");
}

/** DESIGN.md §9.9: nur Überschrift und nummerierte Titel, hängender Einzug, keine weiteren Angaben. */
async function chromiumAgendaList(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  const css=`
    h1{padding-bottom:9pt;margin-bottom:6pt;border-bottom:.75pt solid ${PDF_COLORS.strong}}
    ol{list-style:none;padding:0}
    li{padding-left:7mm;text-indent:-7mm;line-height:1.45;break-inside:avoid;font-variant-numeric:tabular-nums}
    li.main{font-size:11pt;font-weight:600;letter-spacing:-.005em;color:${PDF_COLORS.ink};padding-top:8pt;margin-top:6pt;border-top:.5pt solid ${PDF_COLORS.hairline}}
    li.main:first-child{border-top:0;margin-top:0}
    li.sub{margin-left:9mm;margin-top:3pt;font-size:10pt;color:${PDF_COLORS.secondary}}`;
  const body=`<h1>Tagesordnungspunkte</h1><ol>${topics.map(topic=>`<li class="${topic.parentId===null?"main":"sub"}">TOP ${esc(topic.number)}: ${esc(topic.title)}</li>`).join("")}</ol>`;
  return renderPdf(htmlDocument({title:"Tagesordnung",css,body}),{margin:{top:18,right:18,bottom:20,left:18},metadata:{title:"Tagesordnung"}});
}

async function legacyRenderAgendaListPdf(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  // 18 mm Rand und 20-pt-Titel wie die übrigen pdf-lib-Ausweichdokumente.
  const W=595.28,H=841.89,M=51,TOP=H-M-11;
  let page=pdf.addPage([W,H]),y=TOP;
  const ink=rgb(...pdfRgb("ink")),secondary=rgb(...pdfRgb("secondary"));
  page.drawText("Tagesordnungspunkte",{x:M,y,size:20,font:bold,color:ink});
  page.drawLine({start:{x:M,y:y-10},end:{x:W-M,y:y-10},thickness:.75,color:rgb(...pdfRgb("strong"))});y-=36;
  for(const topic of topics){
    const x=topic.parentId===null?M:M+20,font=topic.parentId===null?bold:regular;
    for(const paragraph of winAnsiSafe(`TOP ${topic.number}: ${topic.title}`,{keepNewlines:true}).split("\n")){
      for(const part of wrapText(paragraph,font,11,W-M-x)){
        if(y<76){page=pdf.addPage([W,H]);y=TOP;}
        page.drawText(part,{x,y,size:11,font,color:topic.parentId===null?ink:secondary});y-=16;
      }
    }
    y-=5;
  }
  return pdf.save();
}
