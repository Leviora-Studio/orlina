// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PageHeader } from "@/components/ui/PageHeader";
import { StatusPill } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { CalendarDays, Clock, Download, EyeOff, FileStack, MapPin, Settings, UserRound } from "lucide-react";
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
  const destinations=await topicDestinations(user,topics.map(t=>t.id));
  const targetMeetings=[];
  if(writer)for(const target of await accessibleMeetings(user))if(target.id!==id&&target.state!=="closed"&&await meetingAccessLevel(user,target)==="write")targetMeetings.push(target);
  const actions:Record<number,React.ReactNode>={};const trails:Record<number,React.ReactNode>={};
  for(const topic of topics){
    const status=writer&&!topic.transferred&&editable?<TopicStatusControl className="min-w-0 flex-1 sm:w-60 sm:flex-none" id={topic.id} title={topic.title} state={topic.state} section={topic.section} isMiscellaneous={topic.isMiscellaneous} revision={meeting.revision}/>:null;
    const transfer=writer&&!topic.transferred&&topic.state!=="withdrawn"&&!topic.isMiscellaneous?<TopicTransferControl compact id={topic.id} scheduled={topic.state==="scheduled"} targets={targetMeetings.filter(m=>!topic.confidential||canManageMeeting(user,m)).map(m=>({value:String(m.id),label:m.title}))}/>:null;
    if(status||transfer)actions[topic.id]=<>{status}{transfer??(status&&<span className="h-9 w-9 shrink-0" aria-hidden="true"/>)}</>;
    if(destinations[topic.id]?.length)trails[topic.id]=<TopicTrail entries={destinations[topic.id]}/>;
  }
  const exportLink="btn-secondary btn-wrap w-full justify-start";
  return <div className="mx-auto max-w-wide">
    <PageHeader breadcrumbs={[{label:"Sitzungsbereiche",href:"/intern/sitzungen"},{label:meeting.committee||"Bereich",href:`/intern/sitzungen/bereich/${meeting.areaId}`},{label:meeting.title}]} title={meeting.title}
      description={<span className="flex flex-wrap items-center gap-2"><StatusPill tone={meeting.state==="closed"?"success":meeting.state==="held"?"neutral":"brand"}>{meetingStates[meeting.state]}</StatusPill><span className="text-small text-muted">{meeting.committee||"Sitzungsbereich"} · {writer?"Sitzungsplanung":"Teilnahme"}</span></span>}
      meta={<>{[{label:"Termin",icon:CalendarDays,value:meeting.startsAt?formatDateTime(meeting.startsAt):"Termin noch offen"},{label:"Ort / Videokonferenz",icon:MapPin,value:meeting.location||"Ort noch offen"},{label:"Sitzungsleitung",icon:UserRound,value:meeting.chair?`Leitung: ${meeting.chair}`:"Sitzungsleitung offen"},{label:"Einreichungsfrist",icon:Clock,value:meeting.submissionDeadline?`Einreichung bis ${formatDateTime(meeting.submissionDeadline)}`:"Keine Einreichungsfrist"}].map(info=><span key={info.label} title={info.label} className="inline-flex min-w-0 max-w-full items-center gap-1.5 text-sm text-secondary sm:mr-3"><Icon icon={info.icon} className="shrink-0 text-muted"/><span className="sr-only">{info.label}: </span><span className="min-w-0 break-words">{info.value}</span></span>)}</>}
      actions={<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto [&>*]:min-w-fit [&>*]:flex-1 sm:[&>*]:flex-none [&>form>button]:flex-1 [&>form>fieldset]:hidden [&>form>p]:basis-full">
        {editable&&!meeting.defaultsApplied&&!!(defaultsArea?.defaultTopics.length||defaultsArea?.includeMiscellaneous)&&<MeetingActionForm action={applyAreaDefaultsToMeetingAction.bind(null,id)} compact submit="Standard-TOPs übernehmen"><input type="hidden" name="revision" value={meeting.revision}/></MeetingActionForm>}
        {writer&&<Link href={`/intern/sitzungen/${id}/einstellungen`} className="btn-secondary btn-wrap max-w-full"><Icon icon={Settings}/>Einstellungen</Link>}
        {canPropose&&<MeetingDialog primary label={writer?"+ TOP anlegen":"+ TOP vorschlagen"} title={writer?"Tagesordnungspunkt anlegen":"Tagesordnungspunkt vorschlagen"}><p className="text-sm text-slate-500">{writer?"Lege einen TOP an und wähle, ob er direkt auf die Tagesordnung kommt.":"Beschreibe dein Anliegen. Die Sitzungsplanung prüft deinen Vorschlag und plant ihn ein."}</p><MeetingActionForm action={createTopicAction} submit={writer?"TOP anlegen":"Vorschlag einreichen"}><input type="hidden" name="meetingId" value={id}/><TopicFields planning={writer} manage={manager} editableState={writer} parentOptions={writer?parentOptions:undefined}/></MeetingActionForm></MeetingDialog>}
      </div>}/>
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <MeetingWorkspace writer={editable} scheduledCount={agenda.length} topics={others.map(t=>({parentState:topics.find(p=>p.id===t.parentId)?.state,id:t.id,title:t.title,description:t.description,presenter:t.presenter,durationMinutes:t.durationMinutes,kind:t.kind,state:t.state,confidential:t.confidential,own:t.createdBy===user.id}))} actions={actions} trails={trails} agenda={<Agenda settings={meeting} actions={actions} trails={trails} meetingId={id} revision={meeting.revision} editable={editable} startsAt={meeting.startsAt?.toISOString()??null} items={agenda.map(({id,title,isFinanceItem,motion,durationMinutes,kind,confidential,presenter,parentId,position,state,section,isMiscellaneous,isFinanceTopic,transferred})=>({id,title,isFinanceItem,motion,isFinanceTopic,transferred,durationMinutes,kind,confidential,presenter,parentId,position,state,section,isMiscellaneous,documentCount:documentCounts.find(d=>d.topicId===id)?.total??0}))}/>}/>
      <aside className="space-y-4 lg:sticky lg:top-6">
        <div className="card divide-y divide-subtle">
          <ResultProtocol meetingId={id} revision={meeting.revision} canWrite={writer} protocol={await currentResultProtocol(id).then((row)=>row&&{id:row.id,filename:row.filename})}/>
          <section className="space-y-3 p-5"><h2 className="text-base font-semibold text-primary">Exporte</h2><div className="space-y-2"><Link href={`/intern/sitzungen/${id}/antragsexport`} className={exportLink}><Icon icon={FileStack}/>Finanzanträge exportieren</Link>{manager&&<><a href={`/api/meetings/${id}/agenda-pdf`} className={exportLink}><Icon icon={Download}/>Tagesordnung als PDF</a><a href={`/api/meetings/${id}/pdf`} className={exportLink}><Icon icon={Download}/>Protokollvorlage als PDF</a>{exportArea?.wordTemplatePath&&exportArea.wordConfiguration&&<a href={`/api/meetings/${id}/word`} className={exportLink}><Icon icon={Download}/>Protokollvorlage als Word</a>}</>}</div>{manager&&<div className="space-y-2 text-xs leading-relaxed text-muted">{exportArea?.wordTemplatePath&&exportArea.wordConfiguration&&<p>Im Word-Dokument muss das Inhaltsverzeichnis einmal aktualisiert werden.</p>}<p className="flex gap-2 rounded-lg bg-neutral-50 px-3 py-2"><Icon icon={EyeOff} size={14} className="mt-0.5 shrink-0"/><span>Alle Exporte enthalten auch vertrauliche TOPs. Protokollvorlagen enthalten zusätzlich die für dich zugänglichen Finanzantragsdaten. Prüfe vor einer Weitergabe den Empfängerkreis.</span></p></div>}</section>
        </div>
        <section className="rounded-xl border border-brand-200 bg-brand-50 p-4"><h2 className="text-sm font-semibold text-brand-900">{meeting.state==="closed"?"Sitzung abgeschlossen":writer?"Vorschläge einplanen":canPropose?"Du möchtest etwas einbringen?":"Einreichung geschlossen"}</h2><p className="mt-1 text-small leading-relaxed text-brand-900/80">{meeting.state==="closed"?"Die Tagesordnung und Unterlagen bleiben zum Nachlesen verfügbar.":writer?"Im Reiter Vorschläge findest du eingereichte Themen. Übernimm sie direkt oder öffne einen TOP für die Feinplanung.":canPropose?"Über TOP vorschlagen reichst du dein Thema ein. Den Stand findest du anschließend unter Vorschläge oder in der Tagesordnung.":"Die Frist für neue Vorschläge ist abgelaufen. Die Tagesordnung und Unterlagen kannst du weiterhin ansehen."}</p></section>
      </aside>
    </div>
  </div>;
}
