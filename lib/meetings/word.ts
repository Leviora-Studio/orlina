// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { deleteConfirmationError } from "@/lib/confirmation";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {readFile} from "node:fs/promises";
import {eq,sql} from "drizzle-orm";
import {db} from "@/lib/db";
import {meetingAreas,meetingDocuments,meetings,type User} from "@/lib/db/schema";
import {absPath,deleteStoredFile,displayFileName,saveNamedBuffer} from "@/lib/attachments";
import {MAX_UPLOAD_BYTES} from "@/lib/constants";
import {reportErrorMessage} from "@/lib/reports/errors";
import {env} from "@/lib/env";
import {createSlotLimiter} from "@/lib/concurrency";
import {allowReport,REPORT_RATE_LIMIT_MESSAGE} from "@/lib/reports/limits";
import {MeetingError,liveMeetingUser,lockAreaSettings,recheckFinanceSourceBoards,requireArea,requireMeeting,visibleTopics} from "./access";
import {agendaTopics} from "./agenda";
import {topicStates} from "./validation";
import {buildWordFromTemplate,inspectWordTemplate,validateWordConfiguration,type WordExportTopic,type WordExportLine} from "./word-template";
import type {MeetingWordConfiguration} from "./word-template-types";

/**
 * Unzipping and parsing a Word package (up to 64 MB XML) runs synchronously on the event loop:
 * at most two such jobs at once, one per person, plus the shared export rate limit.
 */
const wordTemplateSlots=createSlotLimiter({global:2,perKey:1});
async function withWordSlot<T>(user:User,run:()=>Promise<T>,rateLimited=true):Promise<T>{
  // The export route counts the export against the same limit itself.
  if(rateLimited&&!allowReport(user.id))throw new MeetingError(REPORT_RATE_LIMIT_MESSAGE);
  const release=wordTemplateSlots.tryAcquire(`user:${user.id}`);
  if(!release)throw new MeetingError("Gerade werden zu viele Wordvorlagen verarbeitet. Bitte kurz warten und erneut versuchen.");
  try{return await run();}finally{release();}
}
function checkRevision(value:number){if(!Number.isSafeInteger(value)||value<0)throw new MeetingError("Bitte die Vorlageneinstellungen neu laden.");}
export async function wordTemplateSettings(user:User,areaId:number){
  const area=await requireArea(user,areaId,"settings");
  if(!area.wordTemplatePath)return null;
  if(area.wordTemplateInfo)return area.wordTemplateInfo;
  // Fallback für Altbestände ohne zwischengespeicherte Metadaten: immer über das gemeinsame
  // Word-Slot- und Rate-Limit-Budget, damit GET-Anfragen den Event-Loop nicht blockieren.
  return withWordSlot(user,async()=>{
    try{return inspectWordTemplate(await readFile(absPath(area.wordTemplatePath!)));}
    catch{throw new MeetingError("Die Wordvorlage ist nicht lesbar. Bitte erneut hochladen.");}
  });
}
export async function uploadWordTemplate(user:User,areaId:number,file:File,revision:number){
  await requireArea(user,areaId,"settings");checkRevision(revision);
  if(!/\.(docx|dotx)$/i.test(file.name)||!file.size||file.size>MAX_UPLOAD_BYTES)throw new MeetingError("Bitte eine DOCX- oder DOTX-Vorlage bis 25 MB auswählen.");
  const bytes=Buffer.from(await file.arrayBuffer());
  const info=await withWordSlot(user,async()=>{try{return inspectWordTemplate(bytes);}catch(error){throw new MeetingError(reportErrorMessage(error,"Ungültige Wordvorlage.","word-template-upload"));}});
  const configuration=info.configuration;
  const stored=await saveNamedBuffer(`meeting-areas/${areaId}/word-templates`,displayFileName(file.name),bytes,"application/octet-stream");
  let oldPath:string|null=null;
  try{
    await db.transaction(async tx=>{
      const current=await lockAreaSettings(tx,user,areaId);
      if(!current||current.wordTemplateRevision!==revision)throw new MeetingError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");
      oldPath=current.wordTemplatePath;
      await tx.update(meetingAreas).set({wordTemplatePath:stored.relPath,wordTemplateName:stored.filename,wordConfiguration:configuration,wordTemplateInfo:info,wordTemplateRevision:revision+1}).where(eq(meetingAreas.id,areaId));
      await tx.update(meetings).set({revision:sql`${meetings.revision}+1`}).where(trashAnd(activeRows.meetings,eq(meetings.areaId,areaId)));
    });
  }catch(error){await deleteStoredFile(stored.relPath);throw error;}
  if(oldPath)await deleteStoredFile(oldPath);
}
export async function saveWordConfiguration(user:User,areaId:number,configuration:MeetingWordConfiguration,revision:number){
  const area=await requireArea(user,areaId,"settings");checkRevision(revision);
  if(!area.wordTemplatePath)throw new MeetingError("Bitte zuerst eine Wordvorlage hochladen.");
  const template=await readFile(absPath(area.wordTemplatePath));
  await withWordSlot(user,async()=>{try{validateWordConfiguration(template,configuration);}catch(error){throw new MeetingError(reportErrorMessage(error,"Ungültige Vorlageneinstellungen.","word-template-configuration"));}});
  await db.transaction(async tx=>{
    const current=await lockAreaSettings(tx,user,areaId);
    if(!current||current.wordTemplateRevision!==revision||current.wordTemplatePath!==area.wordTemplatePath)throw new MeetingError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");
    await tx.update(meetingAreas).set({wordConfiguration:configuration,wordTemplateRevision:revision+1}).where(eq(meetingAreas.id,areaId));
    await tx.update(meetings).set({revision:sql`${meetings.revision}+1`}).where(trashAnd(activeRows.meetings,eq(meetings.areaId,areaId)));
  });
}
export async function removeWordTemplate(user:User,areaId:number,revision:number,confirmation?:unknown,templateName?:unknown){
  await requireArea(user,areaId,"settings");const invalid=deleteConfirmationError(confirmation);if(invalid)throw new MeetingError(invalid.error);checkRevision(revision);let path:string|null=null;
  await db.transaction(async tx=>{
    const current=await lockAreaSettings(tx,user,areaId);
    if(!current||current.wordTemplateRevision!==revision)throw new MeetingError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");
    if(typeof templateName!=="string"||templateName!==current.wordTemplateName)throw new MeetingError("Bitte den aktuellen Namen der Wordvorlage exakt eingeben.");
    path=current.wordTemplatePath;
    await tx.update(meetingAreas).set({wordTemplatePath:null,wordTemplateName:null,wordConfiguration:null,wordTemplateInfo:null,wordTemplateRevision:revision+1}).where(eq(meetingAreas.id,areaId));
    await tx.update(meetings).set({revision:sql`${meetings.revision}+1`}).where(trashAnd(activeRows.meetings,eq(meetings.areaId,areaId)));
  });
  if(path)await deleteStoredFile(path);
}
export async function buildMeetingAgendaWord(user:User,id:number):Promise<Buffer>{
  const meeting=await requireMeeting(user,id,"manage"),area=await requireArea(user,meeting.areaId,"manage");
  if(!area.wordTemplatePath||!area.wordConfiguration)throw new MeetingError("Für diesen Sitzungsbereich ist keine Wordvorlage hinterlegt.");
  const template=await readFile(absPath(area.wordTemplatePath));
  const accessedBoards=new Set<number>();
  const visible=await visibleTopics(user,id,accessedBoards),topics=agendaTopics(visible,meeting),items:WordExportTopic[]=[];
  // Effective confidentiality: Unter-TOPs are also protected by a confidential parent (also when shown on their own).
  const confidentialIds=new Set(visible.filter(row=>row.confidential).map(row=>row.id));
  for(const topic of topics){
    const parentId=visible.find(row=>row.id===topic.id)?.parentId;
    const confidential=topic.confidential||parentId!=null&&confidentialIds.has(parentId);
    const status=[topic.state!=="scheduled"?topicStates[topic.state]:"",topic.transferred?"Weitergegeben":"",confidential?"Vertraulich":""].filter(Boolean).join(" · ");
    const lines:WordExportLine[]=[];
    if(status)lines.push(status);
    lines.push(`Angesetzte Dauer: ${topic.durationMinutes} Minuten`);
    if(topic.presenter)lines.push(`Verantwortlich für TOP: ${topic.presenter}`);
    if(topic.isFinanceItem&&topic.financeDetails){const d=topic.financeDetails,href=new URL(`/intern/card/${d.cardId}`,env.APP_BASE_URL).href;lines.push({text:`Interne Karte: ${href}`,href},`Antragsteller: ${d.applicant}`,`Konto: ${d.account}`,`Haushaltstitel: ${d.budgetTitle}`,`Beantragter Betrag: ${d.amount||"—"}`);}
    if(topic.description)lines.push(topic.description);
    if(topic.motion?.trim())lines.push(`Beschlussvorschlag: ${topic.motion}`,{text:"Abstimmung: Dafür / Dagegen / Enthaltung",bold:true});
    if(topic.outcome)lines.push(`Ergebnis / Notiz: ${topic.outcome}`);
    const docs=await db.select({filename:meetingDocuments.filename}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,topic.id)));
    if(docs.length)lines.push("Freigegebene Sitzungsunterlagen",...docs.map(doc=>doc.filename));
    items.push({...topic,lines});
  }
  const date=meeting.startsAt,values={SITZUNGSTITEL:meeting.title,GREMIUM:meeting.committee,ORT:meeting.location,SITZUNGSLEITUNG:meeting.chair,DATUM:date?date.toLocaleDateString("de-DE",{timeZone:"Europe/Berlin"}):"",BEGINN:date?date.toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"}):"",ISO_DATUM:date?.toISOString()??""};
  const configuration=area.wordConfiguration;
  const output=await withWordSlot(user,async()=>{try{return buildWordFromTemplate(template,configuration,{topics:items,settings:meeting,values});}catch(error){throw new MeetingError(reportErrorMessage(error,"Der Wordexport konnte nicht erstellt werden.","word-export"));}},false);
  const live=await liveMeetingUser(user),current=await requireMeeting(live,id,"manage"),currentArea=await requireArea(live,meeting.areaId,"manage");
  if(current.revision!==meeting.revision||currentArea.wordTemplateRevision!==area.wordTemplateRevision)throw new MeetingError("Die Sitzung oder Vorlage wurde zwischenzeitlich geändert. Bitte den Export erneut starten.");
  await recheckFinanceSourceBoards(live,accessedBoards);
  return output;
}
