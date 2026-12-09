// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import { CalendarDays, Clock, Download, EyeOff, FileStack, ListOrdered, MapPin, Settings } from "lucide-react";
import { ResultProtocol } from "@/components/meetings/ResultProtocol";
import { currentResultProtocol } from "@/lib/meetings/result-protocol";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { requireMeeting, visibleTopics, meetingAccessLevel, canManageMeeting, accessibleMeetings, requireArea } from "@/lib/meetings/access";
import { agendaTopics } from "@/lib/meetings/agenda";
import { meetingStates } from "@/lib/meetings/validation";
import { formatDateTime } from "@/lib/dates";
import { Agenda } from "@/components/meetings/Agenda";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { TopicFields } from "@/components/meetings/Fields";
import { MeetingDialog } from "@/components/meetings/Dialog";
import { MeetingWorkspace } from "@/components/meetings/Workspace";
import {TopicStatusControl} from "@/components/meetings/TopicStatusControl";
import {TopicTransferControl} from "@/components/meetings/TopicTransferControl";
import {TopicTrail} from "@/components/meetings/TopicTrail";
import {topicDestinations} from "@/lib/meetings/history";
import { createTopicAction,applyAreaDefaultsToMeetingAction } from "../actions";
import { db } from "@/lib/db";
import { meetingDocuments } from "@/lib/db/schema";
import { inArray, count } from "drizzle-orm";
export default async function MeetingPage({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser();const id=parseApiId((await params).id);if(!id)notFound();
  const meeting=await requireMeeting(user,id).catch(()=>null);if(!meeting)notFound();
  const topics=await visibleTopics(user,id);const writer=await meetingAccessLevel(user,meeting)==="write";const manager=canManageMeeting(user,meeting);
  const exportArea=manager?await requireArea(user,meeting.areaId,"manage"):null;
  const defaultsArea=exportArea??(writer?await requireArea(user,meeting.areaId):null);
  const editable=writer&&meeting.state!=="closed";
  const canPropose=meeting.state!=="closed"&&(writer||!meeting.submissionDeadline||meeting.submissionDeadline.getTime()>=Date.now());
  const agenda=agendaTopics(topics,meeting);const agendaIds=new Set(agenda.map(topic=>topic.id));const others=topics.filter(topic=>["deferred","withdrawn"].includes(topic.state)||!agendaIds.has(topic.id));
  const documentCounts=topics.length?await db.select({topicId:meetingDocuments.topicId,total:count()}).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, inArray(meetingDocuments.topicId,topics.map(t=>t.id)))).groupBy(meetingDocuments.topicId):[];
  const parentOptions=topics.filter(topic=>!topic.transferred&&topic.parentId==null&&["scheduled","treated"].includes(topic.state)).map(topic=>({value:String(topic.id),label:`Unter-TOP von: ${topic.title}`}));
  const duration=agenda.reduce((sum,t)=>sum+t.durationMinutes,0);
  const destinations=await topicDestinations(user,topics.map(t=>t.id));
  const targetMeetings=[];
  if(writer)for(const target of await accessibleMeetings(user))if(target.id!==id&&target.state!=="closed"&&await meetingAccessLevel(user,target)==="write")targetMeetings.push(target);
  const actions:Record<number,React.ReactNode>={};
  for(const topic of topics)actions[topic.id]=<>{writer&&!topic.transferred&&<>{editable&&<TopicStatusControl id={topic.id} title={topic.title} state={topic.state} section={topic.section} isMiscellaneous={topic.isMiscellaneous} revision={meeting.revision}/>}{topic.state!=="withdrawn"&&!topic.isMiscellaneous&&<TopicTransferControl id={topic.id} scheduled={topic.state==="scheduled"} targets={targetMeetings.filter(m=>!topic.confidential||canManageMeeting(user,m)).map(m=>({value:String(m.id),label:m.title}))}/>}</>}<div className="w-full"><TopicTrail entries={destinations[topic.id]??[]}/></div></>;
  return <div className="mx-auto max-w-wide space-y-6">
    <Breadcrumbs items={[{label:"Sitzungsbereiche",href:"/intern/sitzungen"},{label:meeting.committee||"Bereich",href:`/intern/sitzungen/bereich/${meeting.areaId}`},{label:meeting.title}]}/>
    <header className="flex flex-col items-start justify-between gap-4 sm:flex-row"><div className="min-w-0 w-full flex-1"><h1 className="break-words text-2xl font-bold text-primary">{meeting.title}</h1><div className="mt-2 flex flex-wrap items-center gap-2"><span className="inline-flex h-6 items-center gap-1.5 rounded-full bg-brand-50 px-2.5 text-xs font-medium text-brand-800"><span className="h-1.5 w-1.5 rounded-full bg-brand-600" aria-hidden/>{meetingStates[meeting.state]}</span><span className="text-xs text-muted">{writer?"Sitzungsplanung":"Teilnahme"}</span></div></div><div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto sm:justify-end">
      {canPropose&&<MeetingDialog primary label={writer?"+ TOP anlegen":"+ TOP vorschlagen"} title={writer?"Tagesordnungspunkt anlegen":"Tagesordnungspunkt vorschlagen"}><p className="text-sm text-slate-500">{writer?"Lege einen TOP an und wähle, ob er direkt auf die Tagesordnung kommt.":"Beschreibe dein Anliegen. Die Sitzungsplanung prüft deinen Vorschlag und plant ihn ein."}</p><MeetingActionForm action={createTopicAction} submit={writer?"TOP anlegen":"Vorschlag einreichen"}><input type="hidden" name="meetingId" value={id}/><TopicFields planning={writer} manage={manager} editableState={writer} parentOptions={writer?parentOptions:undefined}/></MeetingActionForm></MeetingDialog>}
      {editable&&!meeting.defaultsApplied&&!!(defaultsArea?.defaultTopics.length||defaultsArea?.includeMiscellaneous)&&<MeetingActionForm action={applyAreaDefaultsToMeetingAction.bind(null,id)} compact submit="Standard-TOPs übernehmen"><input type="hidden" name="revision" value={meeting.revision}/></MeetingActionForm>}
      {writer&&<Link href={`/intern/sitzungen/${id}/einstellungen`} className="btn-secondary max-w-full h-auto min-h-9 py-2 whitespace-normal"><Icon icon={Settings}/>Einstellungen</Link>}
    </div></header>
    <dl className="card grid gap-x-8 gap-y-3 px-5 py-4 sm:grid-cols-2 xl:grid-cols-4">{[{label:"Termin",icon:CalendarDays,value:meeting.startsAt?formatDateTime(meeting.startsAt):"Termin noch offen"},{label:"Ort / Videokonferenz",icon:MapPin,value:meeting.location||"Ort noch offen"},{label:"Geplanter Umfang",icon:ListOrdered,value:`${agenda.length} TOP${agenda.length===1?"":"s"} · ${duration} Minuten`},{label:"Einreichungsfrist",icon:Clock,value:meeting.submissionDeadline?formatDateTime(meeting.submissionDeadline):"Keine Frist festgelegt"}].map(info=><div key={info.label} className="flex min-w-0 items-start gap-3"><Icon icon={info.icon} className="mt-0.5 text-muted"/><div className="min-w-0"><dt className="text-xs font-medium text-muted">{info.label}</dt><dd className="mt-0.5 break-words text-sm font-medium text-primary">{info.value}</dd></div></div>)}</dl>
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <MeetingWorkspace writer={editable} scheduledCount={agenda.length} topics={others.map(t=>({parentState:topics.find(p=>p.id===t.parentId)?.state,id:t.id,title:t.title,description:t.description,presenter:t.presenter,durationMinutes:t.durationMinutes,kind:t.kind,state:t.state,confidential:t.confidential,own:t.createdBy===user.id}))} actions={actions} agenda={<><div className="mb-5"><h2 className="text-lg font-semibold text-primary">Tagesordnung</h2><p className="mt-1 text-sm text-muted">{editable?"Ziehe TOPs am Griff in die gewünschte Reihenfolge. Haupt-TOPs nehmen ihre Unter-TOPs mit.":"Der geplante Ablauf deiner Sitzung. Öffne einen TOP für Details und Unterlagen."}</p></div><Agenda settings={meeting} actions={actions} meetingId={id} revision={meeting.revision} editable={editable} startsAt={meeting.startsAt?.toISOString()??null} items={agenda.map(({id,title,isFinanceItem,motion,durationMinutes,kind,confidential,presenter,parentId,position,state,section,isMiscellaneous,isFinanceTopic,transferred})=>({id,title,isFinanceItem,motion,isFinanceTopic,transferred,durationMinutes,kind,confidential,presenter,parentId,position,state,section,isMiscellaneous,documentCount:documentCounts.find(d=>d.topicId===id)?.total??0}))}/></>}/>
      <aside className="space-y-4 lg:sticky lg:top-6"><ResultProtocol meetingId={id} revision={meeting.revision} canWrite={writer} protocol={await currentResultProtocol(id)}/><section className="card p-5"><h2 className="text-base font-semibold text-primary">Rund um die Sitzung</h2><dl className="mt-4 space-y-3 text-sm"><div><dt className="text-xs font-medium text-muted">Sitzungsleitung</dt><dd className="mt-0.5 break-words text-primary">{meeting.chair||"Noch nicht festgelegt"}</dd></div><div><dt className="text-xs font-medium text-muted">Einreichungsfrist</dt><dd className="mt-0.5 text-primary">{meeting.submissionDeadline?formatDateTime(meeting.submissionDeadline):"Keine Frist festgelegt"}</dd></div></dl><div className="mt-5 space-y-2 border-t border-subtle pt-4"><Link href={`/intern/sitzungen/${id}/antragsexport`} className="btn-secondary w-full justify-center"><Icon icon={FileStack}/>Finanzanträge exportieren</Link>{manager&&<><a href={`/api/meetings/${id}/agenda-pdf`} className="btn-secondary w-full justify-center max-w-full h-auto min-h-9 py-2 whitespace-normal"><Icon icon={Download}/>Tagesordnung als PDF</a><a href={`/api/meetings/${id}/pdf`} className="btn-secondary w-full justify-center max-w-full h-auto min-h-9 py-2 whitespace-normal"><Icon icon={Download}/>Protokollvorlage als PDF</a>{exportArea?.wordTemplatePath&&exportArea.wordConfiguration&&<><a href={`/api/meetings/${id}/word`} className="btn-secondary w-full justify-center max-w-full h-auto min-h-9 py-2 whitespace-normal"><Icon icon={Download}/>Protokollvorlage als Word</a><p className="text-xs leading-relaxed text-muted">Das Inhaltsverzeichnis muss einmal aktualisiert werden.</p></>}<p className="flex gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-relaxed text-muted"><Icon icon={EyeOff} size={14} className="mt-0.5"/><span>Alle Exporte enthalten auch vertrauliche TOPs. Protokollvorlagen enthalten zusätzlich die für dich zugänglichen Finanzantragsdaten. Prüfe vor einer Weitergabe den Empfängerkreis.</span></p></>}</div></section>
      <section className="rounded-lg border border-brand-200 bg-brand-50 p-5"><h2 className="text-sm font-semibold text-brand-900">{meeting.state==="closed"?"Sitzung abgeschlossen":writer?"Vorschläge einplanen":canPropose?"Du möchtest etwas einbringen?":"Einreichung geschlossen"}</h2><p className="mt-1.5 text-sm leading-relaxed text-brand-900/80">{meeting.state==="closed"?"Die Tagesordnung und Unterlagen bleiben zum Nachlesen verfügbar.":writer?"Im Reiter Vorschläge findest du eingereichte Themen. Übernimm sie direkt oder öffne einen TOP für die Feinplanung.":canPropose?"Über TOP vorschlagen reichst du dein Thema ein. Den Stand findest du anschließend unter Vorschläge oder in der Tagesordnung.":"Die Frist für neue Vorschläge ist abgelaufen. Die Tagesordnung und Unterlagen kannst du weiterhin ansehen."}</p></section></aside>
    </div>
  </div>;
}
