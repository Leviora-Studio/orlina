// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { moveToTrash } from "@/lib/trash";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {asc,and,eq,sql} from "drizzle-orm";
import {db} from "@/lib/db";
import {meetingAreaTemplates,meetingAreas,users,type User} from "@/lib/db/schema";
import {canManageTemplates} from "@/lib/auth";
import {isLiveTemplateManager} from "@/lib/authz";
import {isDbId} from "@/lib/db-id";
import {sanitizeSingleLine,sanitizeMultiLine} from "@/lib/text";
import {MeetingError,requireArea,lockAreaSettings,canManageArea} from "./access";
import {defaultTopicsInput,type DefaultTopic} from "./presets";
function manager(user:User){if(!user.isActive||!canManageTemplates(user))throw new MeetingError("Vorlagenverwaltung erfordert Admin- oder Vorlagenverwalterrechte.");}
function topics(raw:unknown):DefaultTopic[]{const parsed=defaultTopicsInput.safeParse(raw);if(!parsed.success)throw new MeetingError("Bitte Titel, Dauer und maximal 200 Standard-TOPs prüfen.");return parsed.data;}
function revision(value:number){if(!Number.isSafeInteger(value)||value<0)throw new MeetingError("Bitte neu laden.");}
export async function meetingTemplates(user:User){if(!user.isActive)throw new MeetingError("Kein Zugriff.");return db.select().from(meetingAreaTemplates).where(activeRows.meetingAreaTemplates).orderBy(asc(meetingAreaTemplates.name));}
export async function saveMeetingTemplate(user:User,id:number|null,name:string,description:string,raw:unknown,rev:number){
 manager(user);revision(rev);name=sanitizeSingleLine(name);description=sanitizeMultiLine(description);
 if(id!=null&&!isDbId(id))throw new MeetingError("Die Vorlage ist nicht verfügbar.");
 if(!name||name.length>120||description.length>5000)throw new MeetingError("Bitte einen gültigen Vorlagennamen und eine Beschreibung angeben.");
 const values={name,description,topics:topics(raw)};
 return db.transaction(async tx=>{
  if(!await isLiveTemplateManager(tx,user.id,user.sessionVersion))throw new MeetingError("Vorlagenverwaltung erfordert Admin- oder Vorlagenverwalterrechte.");
  if(id==null){const [created]=await tx.insert(meetingAreaTemplates).values(values).returning();return created.id;}
  const updated=await tx.update(meetingAreaTemplates).set({...values,revision:sql`${meetingAreaTemplates.revision}+1`}).where(and(eq(meetingAreaTemplates.id,id),eq(meetingAreaTemplates.revision,rev))).returning({id:meetingAreaTemplates.id});
  if(!updated.length)throw new MeetingError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");return id;
 });
}
export async function deleteMeetingTemplate(user:User,id:number,rev:number,entityName?:unknown){
  manager(user); revision(rev);
  await moveToTrash(user,"meeting_template",id,"LÖSCHEN",{revision:rev,entityName});
}
/**
 * Standard-TOPs für die Anzeige in den Bereichseinstellungen: Personen ohne vollständige
 * Bereichsverwaltung erhalten keine vertraulichen Haupt- oder Unter-TOPs.
 */
export function visibleDefaultTopics(defaults:DefaultTopic[],fullManager:boolean):DefaultTopic[]{
 if(fullManager)return defaults;
 return defaults.filter(root=>!root.confidential).map(root=>({...root,children:root.children.filter(child=>!child.confidential)}));
}
const hasConfidentialDefault=(defaults:DefaultTopic[])=>defaults.some(root=>root.confidential||root.children.some(child=>child.confidential));
const hasConfidentialMiscellaneous=(defaults:DefaultTopic[])=>defaults.some(root=>root.section==="public"&&root.confidential&&root.title.trim().toLocaleLowerCase("de")==="sonstiges");
/**
 * Confidential default TOPs become TOPs that only the area management can see. Delegated settings
 * managers never see them in the UI and may not submit `confidential: true`; existing confidential
 * defaults (roots and parent-bound sub-TOPs) are preserved unchanged server-side. The automatic
 * "Sonstiges" TOP is never confidential.
 */
export function mergeConfidentialDefaults(defaults:DefaultTopic[],stored:unknown,fullManager:boolean,includeMiscellaneous:boolean):DefaultTopic[]{
 if(includeMiscellaneous&&hasConfidentialMiscellaneous(defaults))throw new MeetingError("Der Sonstiges-TOP kann nicht vertraulich sein.");
 if(fullManager)return defaults;
 if(hasConfidentialDefault(defaults))throw new MeetingError("Vertrauliche Standard-TOPs kann nur die Bereichsverwaltung festlegen, ändern oder entfernen.");
 const parsed=defaultTopicsInput.safeParse(stored);
 const prev=parsed.success?parsed.data:[];
 if(!hasConfidentialDefault(prev))return defaults;
 const nonConfPrev=prev.filter(root=>!root.confidential);
 const mergedPublic=defaults.map(root=>({...root,children:[...root.children]}));
 const keyOf=(root:DefaultTopic)=>`${root.section}\0${root.title}`;
 const prevByKey=new Map<string,DefaultTopic[]>();
 for(const root of nonConfPrev)prevByKey.set(keyOf(root),[...(prevByKey.get(keyOf(root))??[]),root]);
 const nextByKey=new Map<string,DefaultTopic[]>();
 for(const root of mergedPublic)nextByKey.set(keyOf(root),[...(nextByKey.get(keyOf(root))??[]),root]);
 for(const [key,prevGroup] of prevByKey){
  if(!prevGroup.some(root=>root.children.some(child=>child.confidential)))continue;
  const nextGroup=nextByKey.get(key)??[];
  if(nextGroup.length<prevGroup.length)throw new MeetingError("Vertrauliche Standard-TOPs kann nur die Bereichsverwaltung festlegen, ändern oder entfernen.");
  for(let i=0;i<prevGroup.length;i++){
   const confChildren=prevGroup[i].children.map((child,idx)=>({child,idx})).filter(entry=>entry.child.confidential);
   if(!confChildren.length)continue;
   const children=nextGroup[i].children;
   for(const {child,idx} of confChildren)children.splice(Math.min(idx,children.length),0,child);
  }
 }
 // Vertrauliche Haupt-TOPs behalten ihre ursprüngliche Position und Unter-TOPs unverändert.
 const merged=[...mergedPublic];
 for(let index=0;index<prev.length;index++){
  if(prev[index].confidential)merged.splice(Math.min(index,merged.length),0,prev[index]);
 }
 const checked=defaultTopicsInput.safeParse(merged);
 if(!checked.success)throw new MeetingError("Bitte Titel, Dauer und maximal 200 Standard-TOPs prüfen.");
 if(includeMiscellaneous&&hasConfidentialMiscellaneous(checked.data))throw new MeetingError("Der Sonstiges-TOP kann nicht vertraulich sein.");
 return checked.data;
}
export function checkConfidentialDefaults(defaults:DefaultTopic[],stored:unknown,fullManager:boolean,includeMiscellaneous:boolean){
 mergeConfidentialDefaults(defaults,stored,fullManager,includeMiscellaneous);
}
export async function saveAreaDefaults(user:User,areaId:number,raw:unknown,rev:number,includeMiscellaneous?:boolean){
 await requireArea(user,areaId,"settings");revision(rev);const defaults=topics(raw);
 await db.transaction(async tx=>{
 const area=await lockAreaSettings(tx,user,areaId);
 const [actor]=await tx.select().from(users).where(eq(users.id,user.id));
 const nextDefaults=mergeConfidentialDefaults(defaults,area.defaultTopics,!!actor&&canManageArea(actor,area),includeMiscellaneous??area.includeMiscellaneous);
 const rows=await tx.update(meetingAreas).set({defaultTopics:nextDefaults,...(includeMiscellaneous!==undefined?{includeMiscellaneous}:{}),defaultTopicsRevision:sql`${meetingAreas.defaultTopicsRevision}+1`}).where(and(eq(meetingAreas.id,areaId),eq(meetingAreas.defaultTopicsRevision,rev))).returning({id:meetingAreas.id});
 if(!rows.length)throw new MeetingError("Die Standard-TOPs wurden zwischenzeitlich geändert. Bitte neu laden.");
 });
}
export async function applyMeetingTemplate(user:User,areaId:number,templateId:number|null,rev:number){
 await requireArea(user,areaId,"settings");revision(rev);
 await db.transaction(async tx=>{
  const area=await lockAreaSettings(tx,user,areaId);
  if(!area||area.defaultTopicsRevision!==rev)throw new MeetingError("Die Standard-TOPs wurden zwischenzeitlich geändert. Bitte neu laden.");
  const [template]=templateId==null?[]:await tx.select().from(meetingAreaTemplates).where(trashAnd(activeRows.meetingAreaTemplates, eq(meetingAreaTemplates.id,templateId)));
  if(templateId!=null&&!template)throw new MeetingError("Die Vorlage existiert nicht mehr.");
  const defaults=topics(template?.topics??[]);
  // Applying a template replaces all defaults: delegated settings managers may neither apply a
  // template containing confidential TOPs nor overwrite existing confidential defaults.
  const [actor]=await tx.select().from(users).where(eq(users.id,user.id));
  const fullManager=!!actor&&canManageArea(actor,area);
  const existing=defaultTopicsInput.safeParse(area.defaultTopics);
  if(!fullManager&&(hasConfidentialDefault(defaults)||(existing.success&&hasConfidentialDefault(existing.data))))throw new MeetingError("Vertrauliche Standard-TOPs kann nur die Bereichsverwaltung festlegen, ändern oder entfernen.");
  mergeConfidentialDefaults(defaults,area.defaultTopics,fullManager,area.includeMiscellaneous);
  await tx.update(meetingAreas).set({defaultTopics:defaults,defaultTopicsTemplateId:templateId,defaultTopicsRevision:rev+1}).where(eq(meetingAreas.id,areaId));
 });
}
