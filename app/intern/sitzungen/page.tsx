// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Icon } from "@/components/ui/Icon";
import { ArrowRight, CalendarDays, ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import Link from "next/link";
import { MeetingDialog } from "@/components/meetings/Dialog";
import { requireUser } from "@/lib/auth";
import { accessibleAreas, accessibleMeetings, meetingAccessLevel, personalTopics } from "@/lib/meetings/access";
import { readableCard } from "@/lib/meetings/service";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { TopicFields } from "@/components/meetings/Fields";
import {TopicTransferControl} from "@/components/meetings/TopicTransferControl";
import {TopicTrail} from "@/components/meetings/TopicTrail";
import {personalTopicHistory} from "@/lib/meetings/history";
import { saveAreaAction, createTopicAction, resolvePersonalTopicAction } from "./actions";
import { parseApiId } from "@/lib/api";
import { notFound } from "next/navigation";
import { MeetingAreaGrid } from "@/components/meetings/AreaGrid";
import { sortByPersonalOrder } from "@/lib/board-order";
export const metadata = { title: "Sitzungen — Orlina" };
export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  const user = await requireUser(); const query = await searchParams;
  const areas = await sortByPersonalOrder("meeting_area", user.id, await accessibleAreas(user));
  const rows = await accessibleMeetings(user); const backlog = await personalTopics(user); const past = await personalTopics(user,"past");
  let cardId: number | null = null;
  if (query.card != null) { cardId = parseApiId(query.card); if (!cardId) notFound(); try { await readableCard(user,cardId); } catch { notFound(); } }
  const targets:{value:string;label:string}[] = [];
  for(const meeting of rows){const level=await meetingAccessLevel(user,meeting);if(meeting.state!=="closed"&&(level==="write"||!meeting.submissionDeadline||meeting.submissionDeadline.getTime()>=Date.now()))targets.push({value:String(meeting.id),label:meeting.title});}
  const history:Record<number,Awaited<ReturnType<typeof personalTopicHistory>>>={};
  for(const topic of [...backlog,...past])history[topic.id]=await personalTopicHistory(user,topic.id);
    const topicItem=(topic:typeof backlog[number],past:boolean)=>{const withdrawn=history[topic.id].at(-1)?.state==="withdrawn";return <article key={topic.id} data-personal-topic={topic.id} className="py-1"><details className="group/topic"><summary className="flex cursor-pointer list-none items-start gap-2 rounded-lg px-2 py-2 hover:bg-surface-hover [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={16} className="mt-0.5 shrink-0 text-muted transition-transform duration-fast group-open/topic:rotate-90"/><span className="min-w-0 flex-1 break-words text-sm font-medium text-primary">{topic.title}</span>{past?<span className="inline-flex h-6 shrink-0 items-center rounded-md bg-success-50 px-2 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200">{topic.resolvedAt?"Erledigt":"Behandelt"}</span>:withdrawn&&<span className="inline-flex h-6 shrink-0 items-center rounded-md bg-danger-50 px-2 text-xs font-medium text-danger-800 ring-1 ring-inset ring-danger-200">Zurückgezogen</span>}</summary><div className="space-y-3 pb-3 pl-8 pr-2 pt-1"><Link href={`/intern/sitzungen/top/${topic.id}`} aria-label={topic.title} className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline">Thema öffnen <Icon icon={ArrowRight} size={14}/></Link><TopicTrail entries={history[topic.id]} personal/>{!past&&<div className="flex flex-col gap-2 [&>button]:w-full [&>form>button]:flex-1 [&>form>fieldset]:hidden [&>form>p]:basis-full"><TopicTransferControl id={topic.id} targets={targets} personal/>{withdrawn&&<MeetingActionForm action={resolvePersonalTopicAction.bind(null,topic.id)} compact submit="Als erledigt markieren">{null}</MeetingActionForm>}</div>}</div></details></article>;};
  return <div className="mx-auto max-w-wide">
    <PageHeader title="Sitzungsbereiche" description={`Sitzungen pro Gremium planen. Freigaben gelten gemeinsam für den gesamten Bereich.${areas.length>1?" Ziehe Kacheln am Griff, um deine Reihenfolge festzulegen.":""}`} actions={<MeetingDialog primary label="+ Neuer Sitzungsbereich" title="Sitzungsbereich anlegen"><MeetingActionForm action={saveAreaAction.bind(null,null)} submit="Bereich anlegen"><label className="block"><span className="label">Bezeichnung</span><input name="name" className="input" required maxLength={200}/></label><label className="block"><span className="label">Beschreibung</span><textarea name="description" className="input" maxLength={5000}/></label></MeetingActionForm></MeetingDialog>}/>
    {!areas.length&&<div className="rounded-xl border border-dashed border-strong bg-surface px-6 py-12 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-200/70"><Icon icon={CalendarDays} size={24}/></span><h2 className="mt-3 text-sm font-semibold text-primary">Dein erster Sitzungsbereich</h2><p className="mx-auto mt-1 max-w-sm text-small text-muted">Lege einen Bereich für dein Gremium an. Darin bündelst du Sitzungen und vergibst die gemeinsamen Freigaben.</p></div>}
    {areas.length>0&&<MeetingAreaGrid areas={areas} meetings={rows}/>}
    <section aria-labelledby="themenspeicher" className="card mt-8 p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><h2 id="themenspeicher" className="text-base font-semibold text-primary">Mein Themenspeicher</h2><span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold tabular-nums text-secondary">{backlog.length+past.length}</span></div><p className="mt-1 text-small text-muted">Eigene Themen sammeln und später einer Sitzung vorschlagen. Den Verlauf siehst du direkt beim Thema.</p></div>
      <MeetingDialog label={cardId!=null?"+ Thema mit Kartenverknüpfung anlegen":"+ Thema anlegen"} title="Thema anlegen" initialOpen={cardId!=null}><MeetingActionForm action={createTopicAction} submit="Thema anlegen">
        {cardId!=null&&<><input type="hidden" name="cardId" value={cardId}/><p className="text-sm text-slate-500">Die Karte bleibt durch ihre Board-Rechte geschützt. Titel und Beschreibung des TOPs werden bewusst separat eingegeben.</p></>}
        <TopicFields editableState={false}/>
      </MeetingActionForm></MeetingDialog></div>
      <h3 className="mt-5 text-xs font-semibold uppercase tracking-wide text-muted">Aktuelle Themen</h3>
      {!backlog.length?<p className="mt-2 text-sm text-muted">Keine aktuellen Themen.</p>:<div className="-mx-2 mt-1 divide-y divide-subtle">{backlog.map(topic=>topicItem(topic,false))}</div>}
      <details className="group/past mt-4 border-t border-subtle pt-4"><summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted hover:text-primary [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={14} className="transition-transform duration-fast group-open/past:rotate-90"/>Vergangene Themen <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold normal-case tabular-nums text-secondary">{past.length}</span></summary><p className="mt-2 text-small text-muted">Behandelte oder als erledigt markierte Themen mit ihrem vollständigen Aktivitätsverlauf.</p>
        {!past.length?<p className="mt-2 text-sm text-muted">Noch keine vergangenen Themen.</p>:<div className="-mx-2 mt-1 divide-y divide-subtle">{past.map(topic=>topicItem(topic,true))}</div>}
      </details>
    </section>
  </div>;
}
