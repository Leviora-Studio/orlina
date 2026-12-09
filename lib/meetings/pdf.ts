// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb, PDFString } from "pdf-lib";
import { env } from "@/lib/env";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { meetingDocuments, type User } from "@/lib/db/schema";
import { requireMeeting, visibleTopics } from "./access";
import { agendaTopics, agendaSections, agendaSectionLabels } from "./agenda";
import { topicKinds,topicStates } from "./validation";
import { formatDateTime } from "@/lib/dates";
import { winAnsiSafe, wrapText } from "@/lib/pdf";
import { renderAgendaListPdf } from "./agenda-pdf";
import { renderPdf, withPdfFallback } from "@/lib/pdf-render/chromium";
import { esc, escLines, factsHtml, footerTemplate, formatDateTimeDe, headerTemplate, htmlDocument, PDF_COLORS } from "@/lib/pdf-render/document";

export async function buildMeetingAgendaListPdf(user:User,id:number):Promise<Uint8Array>{
  const meeting=await requireMeeting(user,id,"manage");
  const topics=agendaTopics(await visibleTopics(user,id),meeting);
  const output=await renderAgendaListPdf(topics);
  await requireMeeting(user,id,"manage");
  return output;
}
/** Owner/admin export includes confidential TOPs; financial fields still use live board permissions. */
export async function buildMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  return withPdfFallback(() => chromiumMeetingAgendaPdf(user, id), () => legacyBuildMeetingAgendaPdf(user, id), "Protokollvorlage");
}

/** DESIGN.md §9.9: Protokollvorlage mit Bereichsbändern, hängender TOP-Nummerierung und Abstimmungszeile. */
async function chromiumMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  const meeting = await requireMeeting(user,id,"manage");
  const topics = agendaTopics(await visibleTopics(user,id),meeting);
  const fmtTime = (date: Date) => date.toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
  const facts: [string,string][] = [
    ...(meeting.committee ? [["Gremium", meeting.committee] as [string,string]] : []),
    ["Beginn", meeting.startsAt ? formatDateTime(meeting.startsAt) : "Termin noch offen"],
    ...(meeting.location ? [["Ort / Videokonferenz", meeting.location] as [string,string]] : []),
    ...(meeting.chair ? [["Sitzungsleitung", meeting.chair] as [string,string]] : []),
  ];
  let elapsed = 0;
  const sections: string[] = [];
  for (const section of agendaSections(meeting)) {
    const sectionTopics = topics.filter(topic => topic.section === section);
    const minutes = sectionTopics.reduce((sum, topic) => sum + topic.durationMinutes, 0);
    const blocks: string[] = [];
    for (const topic of sectionTopics) {
      const time = meeting.startsAt ? fmtTime(new Date(meeting.startsAt.getTime()+elapsed*60000)) : "";
      elapsed += topic.durationMinutes;
      const meta = [time ? `${time} Uhr` : "", `${topic.durationMinutes} Minuten`, topicKinds[topic.kind], topic.presenter ? `Verantwortlich: ${topic.presenter}` : ""].filter(Boolean).join(" · ");
      const critical = ["deferred","withdrawn"].includes(topic.state);
      const docs = await db.select({filename:meetingDocuments.filename}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,topic.id)));
      let finance = "";
      if (topic.isFinanceItem && topic.financeDetails) {
        const details = topic.financeDetails;
        const url = new URL(`/intern/card/${details.cardId}`,env.APP_BASE_URL).href;
        finance = `<div class="finance">${factsHtml([["Antragsteller", details.applicant],["Konto", details.account],["Haushaltstitel", details.budgetTitle],["Beantragter Betrag", details.amount||"—"]])}<p class="small" style="margin-top:4pt">Interne Karte: <a href="${esc(url)}">${esc(url)}</a></p></div>`;
      }
      blocks.push(`<article class="topic${topic.parentId==null?"":" sub"}">
        <h3 class="keep">TOP ${esc(topic.number)}: ${esc(topic.title)}</h3>
        <div class="body">
          <p class="state${critical?" critical":""}">${esc(`${topicStates[topic.state]}${topic.transferred?" · Weitergegeben":""}`)}</p>
          <p class="meta">${esc(meta)}</p>
          ${finance}
          ${topic.description ? `<p class="text">${escLines(topic.description)}</p>` : ""}
          ${topic.motion?.trim() ? `<div class="motion"><div class="label">Beschlussvorschlag</div><p>${escLines(topic.motion)}</p><p class="vote"><strong>Abstimmung: Dafür / Dagegen / Enthaltung</strong></p></div>` : ""}
          ${topic.outcome ? `<div class="outcome"><div class="label">Ergebnis / Notiz</div><p>${escLines(topic.outcome)}</p></div>` : ""}
          ${docs.length ? `<div class="docs"><div class="label">Freigegebene Sitzungsunterlagen</div><ul>${docs.map(doc => `<li>${esc(doc.filename)}</li>`).join("")}</ul></div>` : ""}
        </div>
      </article>`);
    }
    if (section === "opening") { sections.push(blocks.join("")); continue; }
    sections.push(`<section><div class="section-title"><span>${esc(agendaSectionLabels[section])}</span><span class="meta">${minutes} Minuten</span></div>${blocks.length ? blocks.join("") : `<p class="muted">Keine TOPs in diesem Bereich eingeplant.</p>`}</section>`);
  }
  const css = `
    .topic{margin-top:12pt;break-inside:avoid-page}
    .topic h3{display:block;padding-left:7mm;text-indent:-7mm;font-size:11pt}
    .topic.sub{margin-left:6mm}
    .topic.sub h3{font-size:10pt;font-weight:500}
    .topic .body{padding-left:7mm;margin-top:2pt}
    .topic .state{font-size:8pt;font-weight:600;color:${PDF_COLORS.secondary}}
    .topic .state.critical{color:${PDF_COLORS.danger}}
    .topic .meta{font-size:8pt;color:${PDF_COLORS.muted};margin-top:1pt}
    .topic .text{margin-top:5pt}
    .topic .motion,.topic .outcome{margin-top:6pt;padding:6pt 9pt;background:${PDF_COLORS.fill};border:.5pt solid ${PDF_COLORS.hairline};border-radius:3pt;break-inside:avoid}
    .topic .motion p{margin-top:2pt}
    .topic .vote{margin-top:6pt !important}
    .topic .docs{margin-top:6pt}
    .topic .docs ul{margin:2pt 0 0;padding-left:12pt;font-size:8.5pt}
    .topic .finance{margin-top:6pt}`;
  const body = `
    <h1>${esc(meeting.title)}</h1>
    <p class="lede" style="margin-top:2pt">Protokollvorlage</p>
    <div style="margin-top:12pt">${factsHtml(facts)}</div>
    <div class="callout info" style="margin-top:10pt">Enthält die Tagesordnung und die für dich zugänglichen Finanzantragsdaten. Vertrauliche TOPs sind enthalten. Bei Weitergabe den Empfängerkreis beachten.</div>
    ${sections.join("")}
    ${topics.length ? "" : `<p class="muted" style="margin-top:14pt">Noch keine freigegebenen TOPs eingeplant.</p>`}`;
  const output = await renderPdf(htmlDocument({ title: `Protokollvorlage ${meeting.title}`, css, body }), {
    margin: { top: 24, right: 18, bottom: 20, left: 18 },
    headerTemplate: headerTemplate({ organization: meeting.committee || "Orlina", documentType: "Protokollvorlage" }),
    footerTemplate: footerTemplate({ title: meeting.title, createdAt: formatDateTimeDe() }),
    metadata: { title: `Protokollvorlage ${meeting.title}` },
  });
  await requireMeeting(user,id,"manage");
  return output;
}

async function legacyBuildMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  const meeting = await requireMeeting(user,id,"manage");
  const topics = agendaTopics(await visibleTopics(user,id),meeting);
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595.28,841.89]), y=780;
  function line(text: string, emphasis=false, size=11, link?:string, tone?:ReturnType<typeof rgb>) {
    const font=emphasis?bold:regular;
    for (const paragraph of winAnsiSafe(text,{keepNewlines:true}).split("\n")) {
      for(const part of wrapText(paragraph,font,size,483)) {
        if(y<65+size){page=pdf.addPage([595.28,841.89]);y=780;}
        page.drawText(part,{x:56,y,size,font,color:tone??(link?rgb(.15,.3,.6):rgb(.1,.15,.23))});
        if(link&&part){const ref=pdf.context.register(pdf.context.obj({Type:"Annot",Subtype:"Link",Rect:[56,y-2,56+font.widthOfTextAtSize(part,size),y+size],Border:[0,0,0],A:{Type:"Action",S:"URI",URI:PDFString.of(link)}}));page.node.addAnnot(ref);}
        y-=size+5;
      }
    }
    y-=7;
  }
  line("Protokollvorlage",true,22);line(meeting.title,true,15);
  if(meeting.committee)line(meeting.committee);
  line(meeting.startsAt?`Beginn: ${formatDateTime(meeting.startsAt)}`:"Termin noch offen");
  if(meeting.location)line(`Ort / Videokonferenz: ${meeting.location}`);
  if(meeting.chair)line(`Sitzungsleitung: ${meeting.chair}`);
  line("Enthält die Tagesordnung und die für dich zugänglichen Finanzantragsdaten. Vertrauliche TOPs sind enthalten. Bei Weitergabe den Empfängerkreis beachten.");
  let elapsed=0;
  for(const section of agendaSections(meeting)) {
    if(section!=="opening")line(agendaSectionLabels[section],true,16);
    const sectionTopics=topics.filter(topic=>topic.section===section);
    if(!sectionTopics.length&&section!=="opening")line("Keine TOPs in diesem Bereich eingeplant.");
  for(const topic of sectionTopics) {
    if(y<170){page=pdf.addPage([595.28,841.89]);y=780;}
    line(`TOP ${topic.number}: ${topic.title}`,true,topic.parentId==null?14:12);
    line(`${topicStates[topic.state]}${topic.transferred?" · Weitergegeben":""}`,true,10,undefined,["deferred","withdrawn"].includes(topic.state)?rgb(.7,.1,.1):undefined);
    const time=meeting.startsAt?new Date(meeting.startsAt.getTime()+elapsed*60000).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"}):"";
    line(`${time?`${time} Uhr | `:""}${topic.durationMinutes} Minuten | ${topicKinds[topic.kind]}`);
    elapsed+=topic.durationMinutes;
    if(topic.presenter)line(`Verantwortlich: ${topic.presenter}`);
    if(topic.isFinanceItem&&topic.financeDetails){
      const details=topic.financeDetails;
      const url=new URL(`/intern/card/${details.cardId}`,env.APP_BASE_URL).href;
      line(`Interne Karte: ${url}`,false,10,url);
      line(`Antragsteller: ${details.applicant}`);
      line(`Konto: ${details.account}`);
      line(`Haushaltstitel: ${details.budgetTitle}`);
      line(`Beantragter Betrag: ${details.amount||"—"}`);
    }
    if(topic.description)line(topic.description);
    if(topic.motion?.trim()){line("Beschlussvorschlag",true);line(topic.motion);line("Abstimmung: Dafür / Dagegen / Enthaltung",true);}
    if(topic.outcome){line("Ergebnis / Notiz",true);line(topic.outcome);}
    const docs=await db.select({filename:meetingDocuments.filename}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,topic.id)));
    if(docs.length){line("Freigegebene Sitzungsunterlagen",true);for(const doc of docs)line(doc.filename);}
  }
  }
  if(!topics.length)line("Noch keine freigegebenen TOPs eingeplant.");
  await requireMeeting(user,id,"manage");
  return pdf.save();
}
