// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {PDFDocument,StandardFonts,rgb} from "pdf-lib";
import {winAnsiSafe,wrapText} from "@/lib/pdf";
import {renderPdf,withPdfFallback} from "@/lib/pdf-render/chromium";
import {esc,htmlDocument} from "@/lib/pdf-render/document";

type AgendaListTopic={number:string;title:string;parentId:number|null};

/** Intentionally accepts only the numbered titles needed by the agenda list. */
export async function renderAgendaListPdf(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  return withPdfFallback(()=>chromiumAgendaList(topics),()=>legacyRenderAgendaListPdf(topics),"Tagesordnung");
}

/** DESIGN.md §9.9: nur Überschrift und nummerierte Titel, hängender Einzug, keine weiteren Angaben. */
async function chromiumAgendaList(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  const css=`
    h1{font-size:18pt;margin-bottom:14pt}
    ol{list-style:none;padding:0}
    li{padding-left:7mm;text-indent:-7mm;font-size:11pt;line-height:1.45;margin-top:7pt;break-inside:avoid}
    li.sub{margin-left:9mm;margin-top:2.5pt;font-size:10.5pt}
    li.main{font-weight:500}
    li.sub{color:#232b37}`;
  const body=`<h1>Tagesordnungspunkte</h1><ol>${topics.map(topic=>`<li class="${topic.parentId===null?"main":"sub"}">TOP ${esc(topic.number)}: ${esc(topic.title)}</li>`).join("")}</ol>`;
  return renderPdf(htmlDocument({title:"Tagesordnung",css,body}),{margin:{top:22,right:20,bottom:22,left:20},metadata:{title:"Tagesordnung"}});
}

async function legacyRenderAgendaListPdf(topics:ReadonlyArray<AgendaListTopic>):Promise<Uint8Array>{
  const pdf=await PDFDocument.create();
  const regular=await pdf.embedFont(StandardFonts.Helvetica),bold=await pdf.embedFont(StandardFonts.HelveticaBold);
  let page=pdf.addPage([595.28,841.89]),y=780;
  page.drawText("Tagesordnungspunkte",{x:56,y,size:22,font:bold,color:rgb(.1,.15,.23)});y-=38;
  for(const topic of topics){
    const x=topic.parentId===null?56:76;
    for(const paragraph of winAnsiSafe(`TOP ${topic.number}: ${topic.title}`,{keepNewlines:true}).split("\n")){
      for(const part of wrapText(paragraph,regular,11,539-x)){
        if(y<76){page=pdf.addPage([595.28,841.89]);y=780;}
        page.drawText(part,{x,y,size:11,font:regular,color:rgb(.1,.15,.23)});y-=16;
      }
    }
    y-=5;
  }
  return pdf.save();
}
