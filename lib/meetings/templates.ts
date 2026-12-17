// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { moveToTrash } from "@/lib/trash";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {asc,and,eq,sql} from "drizzle-orm";
import {db} from "@/lib/db";
import {meetingAreaTemplates,meetingAreas,users,type User} from "@/lib/db/schema";
import {canManageTemplates} from "@/lib/auth";
import {sanitizeSingleLine,sanitizeMultiLine} from "@/lib/text";
import {MeetingError,requireArea,lockAreaSettings,canManageArea} from "./access";
import {defaultTopicsInput,type DefaultTopic} from "./presets";
function manager(user:User){if(!user.isActive||!canManageTemplates(user))throw new MeetingError("Vorlagenverwaltung erfordert Admin- oder Vorlagenverwalterrechte.");}
function topics(raw:unknown):DefaultTopic[]{const parsed=defaultTopicsInput.safeParse(raw);if(!parsed.success)throw new MeetingError("Bitte Titel, Dauer und maximal 200 Standard-TOPs prüfen.");return parsed.data;}
function revision(value:number){if(!Number.isSafeInteger(value)||value<0)throw new MeetingError("Bitte neu laden.");}
export async function meetingTemplates(user:User){if(!user.isActive)throw new MeetingError("Kein Zugriff.");return db.select().from(meetingAreaTemplates).where(activeRows.meetingAreaTemplates).orderBy(asc(meetingAreaTemplates.name));}
export async function saveMeetingTemplate(user:User,id:number|null,name:string,description:string,raw:unknown,rev:number){
 manager(user);revision(rev);name=sanitizeSingleLine(name);description=sanitizeMultiLine(description);
 if(!name||name.length>120||description.length>5000)throw new MeetingError("Bitte einen gültigen Vorlagennamen und eine Beschreibung angeben.");
 const values={name,description,topics:topics(raw)};
 if(id==null){const [created]=await db.insert(meetingAreaTemplates).values(values).returning();return created.id;}
 const updated=await db.update(meetingAreaTemplates).set({...values,revision:sql`${meetingAreaTemplates.revision}+1`}).where(and(eq(meetingAreaTemplates.id,id),eq(meetingAreaTemplates.revision,rev))).returning({id:meetingAreaTemplates.id});
 if(!updated.length)throw new MeetingError("Die Vorlage wurde zwischenzeitlich geändert. Bitte neu laden.");return id;
}
export async function deleteMeetingTemplate(user:User,id:number,rev:number,entityName?:unknown){
  manager(user); revision(rev);
  await moveToTrash(user,"meeting_template",id,"LÖSCHEN",{revision:rev,entityName});
}
/** Confidential defaults (root or child) as comparable JSON; roots without their children. */
function confidentialDefaults(defaults:DefaultTopic[]):string[]{
 const canonical=(value:Record<string,unknown>)=>JSON.stringify(value,Object.keys(value).sort());
 const out:string[]=[];
 for(const {children,...root} of defaults){if(root.confidential)out.push(canonical(root));for(const child of children)if(child.confidential)out.push(canonical({...child,section:root.section}));}
 return out;
}
/**
 * Confidential default TOPs become TOPs that only the area management can see. Delegated settings
 * managers have no confidential-TOP rights: they may keep confidential defaults set by the management
 * unchanged, but neither add nor change one. The automatic "Sonstiges" TOP is never confidential.
 */
export function checkConfidentialDefaults(defaults:DefaultTopic[],stored:unknown,fullManager:boolean,includeMiscellaneous:boolean){
 if(includeMiscellaneous&&defaults.some(root=>root.section==="public"&&root.confidential&&root.title.trim().toLocaleLowerCase("de")==="sonstiges"))throw new MeetingError("Der Sonstiges-TOP kann nicht vertraulich sein.");
 if(fullManager)return;
 const parsed=defaultTopicsInput.safeParse(stored);
 const allowed=parsed.success?confidentialDefaults(parsed.data):[];
 for(const entry of confidentialDefaults(defaults)){const index=allowed.indexOf(entry);if(index<0)throw new MeetingError("Vertrauliche Standard-TOPs kann nur die Bereichsverwaltung festlegen oder ändern.");allowed.splice(index,1);}
}
export async function saveAreaDefaults(user:User,areaId:number,raw:unknown,rev:number,includeMiscellaneous?:boolean){
 await requireArea(user,areaId,"settings");revision(rev);const defaults=topics(raw);
 await db.transaction(async tx=>{
 const area=await lockAreaSettings(tx,user,areaId);
 const [actor]=await tx.select().from(users).where(eq(users.id,user.id));
 checkConfidentialDefaults(defaults,area.defaultTopics,!!actor&&canManageArea(actor,area),includeMiscellaneous??area.includeMiscellaneous);
 const rows=await tx.update(meetingAreas).set({defaultTopics:defaults,...(includeMiscellaneous!==undefined?{includeMiscellaneous}:{}),defaultTopicsRevision:sql`${meetingAreas.defaultTopicsRevision}+1`}).where(and(eq(meetingAreas.id,areaId),eq(meetingAreas.defaultTopicsRevision,rev))).returning({id:meetingAreas.id});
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
  await tx.update(meetingAreas).set({defaultTopics:topics(template?.topics??[]),defaultTopicsTemplateId:templateId,defaultTopicsRevision:rev+1}).where(eq(meetingAreas.id,areaId));
 });
}
