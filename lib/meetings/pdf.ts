// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { PDFDocument, StandardFonts, rgb, PDFString } from "pdf-lib";
import { env } from "@/lib/env";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { meetingDocuments, type User } from "@/lib/db/schema";
import { liveMeetingUser, MeetingError, recheckFinanceSourceBoards, requireMeeting, visibleTopics } from "./access";
import { agendaTopics, agendaSections, agendaSectionLabels } from "./agenda";
import { topicKinds,topicStates } from "./validation";
import { formatDateTime } from "@/lib/dates";
import { winAnsiSafe, wrapText } from "@/lib/pdf";
import { renderAgendaListPdf } from "./agenda-pdf";
import { renderPdf, withPdfFallback } from "@/lib/pdf-render/chromium";
import { esc, escLines, factsHtml, footerTemplate, formatDateTimeDe, headerTemplate, htmlDocument, PDF_COLORS, pdfRgb } from "@/lib/pdf-render/document";

export async function buildMeetingAgendaListPdf(user:User,id:number):Promise<Uint8Array>{
  const meeting=await requireMeeting(user,id,"manage");
  const accessedBoards=new Set<number>();
  const topics=agendaTopics(await visibleTopics(user,id,accessedBoards),meeting);
  const output=await renderAgendaListPdf(topics);
  const live=await liveMeetingUser(user);
  const current=await requireMeeting(live,id,"manage");
  if(current.revision!==meeting.revision)throw new MeetingError("Die Sitzung wurde zwischenzeitlich geändert. Bitte den Export erneut starten.");
  await recheckFinanceSourceBoards(live,accessedBoards);
  return output;
}
/** Owner/admin export includes confidential TOPs; financial fields still use live board permissions. */
export async function buildMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  return withPdfFallback(() => chromiumMeetingAgendaPdf(user, id), () => legacyBuildMeetingAgendaPdf(user, id), "Protokollvorlage");
}

/** DESIGN.md §9.9: Protokollvorlage mit Bereichsüberschriften, TOP-Karten, Status-Chips und Abstimmungszeile. */
async function chromiumMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  const meeting = await requireMeeting(user,id,"manage");
  const accessedBoards = new Set<number>();
  const topics = agendaTopics(await visibleTopics(user,id,accessedBoards),meeting);
  const fmtTime = (date: Date) => date.toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"});
  const facts: [string,string][] = [
    ...(meeting.committee ? [["Gremium", meeting.committee] as [string,string]] : []),
    ["Beginn", meeting.startsAt ? formatDateTime(meeting.startsAt) : "Termin noch offen"],
    ...(meeting.location ? [["Ort / Videokonferenz", meeting.location] as [string,string]] : []),
    ...(meeting.chair ? [["Sitzungsleitung", meeting.chair] as [string,string]] : []),
  ];
  /** Status als Chip wie in der App; Vertagt/Zurückgezogen bleiben rot. */
  const stateTone = (state: string) => ["deferred","withdrawn"].includes(state) ? "danger" : state === "treated" ? "success" : state === "proposed" ? "info" : "";
  let elapsed = 0;
  const sections: string[] = [];
  for (const section of agendaSections(meeting)) {
    const sectionTopics = topics.filter(topic => topic.section === section);
    const minutes = sectionTopics.reduce((sum, topic) => sum + topic.durationMinutes, 0);
    // Haupt-TOP und seine direkt folgenden Unter-TOPs teilen sich eine Karte.
    const groups: { mainId: number; blocks: string[] }[] = [];
    for (const topic of sectionTopics) {
      const time = meeting.startsAt ? fmtTime(new Date(meeting.startsAt.getTime()+elapsed*60000)) : "";
      elapsed += topic.durationMinutes;
      const meta = [time ? `${time} Uhr` : "", `${topic.durationMinutes} Minuten`, topicKinds[topic.kind], topic.presenter ? `Verantwortlich: ${topic.presenter}` : ""].filter(Boolean).join(" · ");
      const tone = stateTone(topic.state);
      const docs = await db.select({filename:meetingDocuments.filename}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,topic.id)));
      let finance = "";
      if (topic.isFinanceItem && topic.financeDetails) {
        const details = topic.financeDetails;
        const url = new URL(`/intern/card/${details.cardId}`,env.APP_BASE_URL).href;
        finance = `<div class="finance">${factsHtml([["Antragsteller", details.applicant],["Konto", details.account],["Haushaltstitel", details.budgetTitle],["Beantragter Betrag", details.amount||"—"]],{ mutedValues: ["Nicht freigegeben"] })}<p class="link">Interne Karte: <a href="${esc(url)}">${esc(url)}</a></p></div>`;
      }
      const isChild = topic.parentId != null && groups.at(-1)?.mainId === topic.parentId;
      const block = `<article class="topic${topic.parentId==null?"":" sub"}">
        <h3 class="keep">TOP ${esc(topic.number)}: ${esc(topic.title)}</h3>
        <div class="status"><span class="chip${tone ? ` ${tone}` : ""}">${esc(`${topicStates[topic.state]}${topic.transferred?" · Weitergegeben":""}`)}</span><span class="meta">${esc(meta)}</span></div>
        ${finance}
        ${topic.description ? `<p class="text">${escLines(topic.description)}</p>` : ""}
        ${topic.motion?.trim() ? `<div class="box"><div class="label">Beschlussvorschlag</div><p>${escLines(topic.motion)}</p><p class="vote"><strong>Abstimmung: Dafür / Dagegen / Enthaltung</strong></p></div>` : ""}
        ${topic.outcome ? `<div class="box"><div class="label">Ergebnis / Notiz</div><p>${escLines(topic.outcome)}</p></div>` : ""}
        ${docs.length ? `<div class="docs"><div class="label">Freigegebene Sitzungsunterlagen</div><ul>${docs.map(doc => `<li>${esc(doc.filename)}</li>`).join("")}</ul></div>` : ""}
      </article>`;
      if (isChild) groups.at(-1)!.blocks.push(block);
      else groups.push({ mainId: topic.id, blocks: [block] });
    }
    const cards = groups.map(group => `<div class="card group">${group.blocks.join("")}</div>`).join("");
    if (section === "opening") { sections.push(cards); continue; }
    sections.push(`<section><div class="section-title"><h2>${esc(agendaSectionLabels[section])}</h2><span class="meta">${minutes} Minuten</span></div>${cards || `<p class="muted empty">Keine TOPs in diesem Bereich eingeplant.</p>`}</section>`);
  }
  const css = `
    .meeting{margin-top:14pt;padding:2pt 12pt}
    .meeting .facts{border-top:0}
    .meeting .facts>div:last-child dt,.meeting .facts>div:last-child dd{border-bottom:0}
    .group{margin-top:9pt;padding:10pt 12pt 11pt;break-inside:auto;-webkit-box-decoration-break:clone;box-decoration-break:clone}
    .topic{break-inside:avoid-page}
    .group>.topic:first-child:not(:last-child){break-after:avoid}
    .topic.sub{margin:10pt 0 0 2mm;padding:1pt 0 1pt 10pt;border-left:1.5pt solid ${PDF_COLORS.hairline}}
    .topic h3{font-size:11pt;font-weight:700;letter-spacing:-.01em}
    .topic.sub h3{font-size:10pt;font-weight:600;letter-spacing:-.005em}
    .topic .status{display:flex;align-items:center;flex-wrap:wrap;gap:3pt 7pt;margin-top:4pt}
    .topic .meta{font-size:8pt;color:${PDF_COLORS.muted}}
    .topic .text{margin-top:6pt;color:${PDF_COLORS.ink}}
    .topic .box{margin-top:7pt;padding:7pt 10pt 8pt;background:${PDF_COLORS.paper};border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;break-inside:avoid}
    .topic .box p{margin-top:2pt}
    .topic .vote{margin-top:6pt !important;padding-top:5pt;border-top:.5pt solid ${PDF_COLORS.hairline}}
    .topic .vote strong{font-weight:700}
    .topic .docs{margin-top:7pt}
    .topic .docs ul{margin:2pt 0 0;padding-left:11pt;font-size:8.5pt;color:${PDF_COLORS.secondary}}
    .topic .finance{margin-top:7pt;padding:0 10pt;border:.5pt solid ${PDF_COLORS.hairline};border-radius:6pt;break-inside:avoid}
    .topic .finance .facts{grid-template-columns:30mm 1fr;border-top:0}
    .topic .finance .facts dt{padding:5pt 8pt 4pt 0}
    .topic .finance .facts dd{font-size:9pt;padding:4pt 0}
    .topic .finance .link{font-size:8pt;color:${PDF_COLORS.secondary};padding:5pt 0 6pt}
    .empty{margin-top:4pt}`;
  const body = `
    <h1>${esc(meeting.title)}</h1>
    <p class="lede" style="margin-top:2pt">Protokollvorlage</p>
    <div class="card meeting">${factsHtml(facts)}</div>
    <div class="callout info" style="margin-top:10pt">Enthält die Tagesordnung und die für dich zugänglichen Finanzantragsdaten. Vertrauliche TOPs sind enthalten. Bei Weitergabe den Empfängerkreis beachten.</div>
    ${sections.join("")}
    ${topics.length ? "" : `<p class="muted" style="margin-top:14pt">Noch keine freigegebenen TOPs eingeplant.</p>`}`;
  const output = await renderPdf(htmlDocument({ title: `Protokollvorlage ${meeting.title}`, css, body }), {
    margin: { top: 24, right: 18, bottom: 20, left: 18 },
    headerTemplate: headerTemplate({ organization: meeting.committee || "Orlina", documentType: "Protokollvorlage" }),
    footerTemplate: footerTemplate({ title: meeting.title, createdAt: formatDateTimeDe() }),
    metadata: { title: `Protokollvorlage ${meeting.title}` },
  });
  const live = await liveMeetingUser(user);
  const current = await requireMeeting(live,id,"manage");
  if (current.revision !== meeting.revision) throw new MeetingError("Die Sitzung wurde zwischenzeitlich geändert. Bitte den Export erneut starten.");
  await recheckFinanceSourceBoards(live, accessedBoards);
  return output;
}

async function legacyBuildMeetingAgendaPdf(user: User, id: number): Promise<Uint8Array> {
  const meeting = await requireMeeting(user,id,"manage");
  const accessedBoards = new Set<number>();
  const topics = agendaTopics(await visibleTopics(user,id,accessedBoards),meeting);
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // Gemeinsame Ausweich-Geometrie: 18 mm Rand, laufende Kopf- und Fußzeile wie in den übrigen pdf-lib-Dokumenten.
  const W=595.28, H=841.89, M=51, TOP=752, WIDTH=W-2*M;
  let page = pdf.addPage([W,H]), y=TOP;
  const ink=rgb(...pdfRgb("ink")), muted=rgb(...pdfRgb("muted")), brand=rgb(...pdfRgb("brand")), danger=rgb(...pdfRgb("danger")), success=rgb(...pdfRgb("success")), strong=rgb(...pdfRgb("strong")), rule=rgb(...pdfRgb("rule"));
  function line(text: string, emphasis=false, size=11, link?:string, tone?:ReturnType<typeof rgb>) {
    const font=emphasis?bold:regular;
    for (const paragraph of winAnsiSafe(text,{keepNewlines:true}).split("\n")) {
      for(const part of wrapText(paragraph,font,size,WIDTH)) {
        if(y<65+size){page=pdf.addPage([W,H]);y=TOP;}
        page.drawText(part,{x:M,y,size,font,color:tone??(link?brand:ink)});
        if(link&&part){const ref=pdf.context.register(pdf.context.obj({Type:"Annot",Subtype:"Link",Rect:[M,y-2,M+font.widthOfTextAtSize(part,size),y+size],Border:[0,0,0],A:{Type:"Action",S:"URI",URI:PDFString.of(link)}}));page.node.addAnnot(ref);}
        y-=size+5;
      }
    }
    y-=7;
  }
  /** Keeps a label together with at least the first lines of its content (layout only). */
  function keep(space: number) { if(y<65+space){page=pdf.addPage([W,H]);y=TOP;} }
  line("Protokollvorlage",true,20);line(meeting.title,true,15);
  if(meeting.committee)line(meeting.committee,false,11,undefined,muted);
  line(meeting.startsAt?`Beginn: ${formatDateTime(meeting.startsAt)}`:"Termin noch offen");
  if(meeting.location)line(`Ort / Videokonferenz: ${meeting.location}`);
  if(meeting.chair)line(`Sitzungsleitung: ${meeting.chair}`);
  line("Enthält die Tagesordnung und die für dich zugänglichen Finanzantragsdaten. Vertrauliche TOPs sind enthalten. Bei Weitergabe den Empfängerkreis beachten.",false,10,undefined,muted);
  let elapsed=0;
  for(const section of agendaSections(meeting)) {
    if(section!=="opening"){
      keep(145);
      y-=6;line(agendaSectionLabels[section],true,15);
      page.drawLine({start:{x:M,y:y+14},end:{x:W-M,y:y+14},thickness:.75,color:strong});y-=2;
    }
    const sectionTopics=topics.filter(topic=>topic.section===section);
    if(!sectionTopics.length&&section!=="opening")line("Keine TOPs in diesem Bereich eingeplant.");
  for(const topic of sectionTopics) {
    if(y<170){page=pdf.addPage([W,H]);y=TOP;}
    line(`TOP ${topic.number}: ${topic.title}`,true,topic.parentId==null?14:12);
    line(`${topicStates[topic.state]}${topic.transferred?" · Weitergegeben":""}`,true,10,undefined,["deferred","withdrawn"].includes(topic.state)?danger:topic.state==="treated"?success:muted);
    const time=meeting.startsAt?new Date(meeting.startsAt.getTime()+elapsed*60000).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"}):"";
    line(`${time?`${time} Uhr | `:""}${topic.durationMinutes} Minuten | ${topicKinds[topic.kind]}`,false,10,undefined,muted);
    elapsed+=topic.durationMinutes;
    if(topic.presenter)line(`Verantwortlich: ${topic.presenter}`,false,10,undefined,muted);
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
    if(topic.motion?.trim()){keep(70);line("Beschlussvorschlag",true);line(topic.motion);line("Abstimmung: Dafür / Dagegen / Enthaltung",true);}
    if(topic.outcome){keep(50);line("Ergebnis / Notiz",true);line(topic.outcome);}
    const docs=await db.select({filename:meetingDocuments.filename}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,topic.id)));
    if(docs.length){keep(50);line("Freigegebene Sitzungsunterlagen",true);for(const doc of docs)line(doc.filename);}
  }
  }
  if(!topics.length)line("Noch keine freigegebenen TOPs eingeplant.");
  // Laufende Kopf- und Fußzeile nach dem Umbruch (wie im Chromium-Weg: Organisation/Dokumentart, Titel/Erstellt am/Seite X von Y).
  const pages=pdf.getPages(), createdAt=winAnsiSafe(`Erstellt am ${formatDateTimeDe()}`);
  const organization=wrapText(winAnsiSafe(meeting.committee||"Orlina"),bold,10,WIDTH*.6)[0], titleLines=wrapText(winAnsiSafe(meeting.title),regular,8,WIDTH*.3), footerTitle=titleLines.length>1?`${titleLines[0]} …`:titleLines[0];
  pages.forEach((p,i)=>{
    p.drawText(organization,{x:M,y:H-M,size:10,font:bold,color:ink});
    p.drawText("PROTOKOLLVORLAGE",{x:W-M-regular.widthOfTextAtSize("PROTOKOLLVORLAGE",7.5),y:H-M,size:7.5,font:regular,color:muted});
    p.drawLine({start:{x:M,y:H-M-10},end:{x:W-M,y:H-M-10},thickness:.5,color:rule});
    p.drawLine({start:{x:M,y:48},end:{x:W-M,y:48},thickness:.5,color:rule});
    p.drawText(footerTitle,{x:M,y:30,size:8,font:regular,color:muted});
    p.drawText(createdAt,{x:(W-regular.widthOfTextAtSize(createdAt,8))/2,y:30,size:8,font:regular,color:muted});
    const label=`Seite ${i+1} von ${pages.length}`;p.drawText(label,{x:W-M-regular.widthOfTextAtSize(label,8),y:30,size:8,font:regular,color:muted});
  });
  const live=await liveMeetingUser(user);
  const current=await requireMeeting(live,id,"manage");
  if(current.revision!==meeting.revision)throw new MeetingError("Die Sitzung wurde zwischenzeitlich geändert. Bitte den Export erneut starten.");
  await recheckFinanceSourceBoards(live,accessedBoards);
  return pdf.save();
}
