// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Icon } from "@/components/ui/Icon";
import { ArrowRight, CalendarDays } from "lucide-react";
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
export const metadata = { title: "Sitzungen — Orlina" };
export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ card?: string }> }) {
  const user = await requireUser(); const query = await searchParams;
  const areas = await accessibleAreas(user);
  const rows = await accessibleMeetings(user); const backlog = await personalTopics(user); const past = await personalTopics(user,"past");
  let cardId: number | null = null;
  if (query.card != null) { cardId = parseApiId(query.card); if (!cardId) notFound(); try { await readableCard(user,cardId); } catch { notFound(); } }
  const targets:{value:string;label:string}[] = [];
  for(const meeting of rows){const level=await meetingAccessLevel(user,meeting);if(meeting.state!=="closed"&&(level==="write"||!meeting.submissionDeadline||meeting.submissionDeadline.getTime()>=Date.now()))targets.push({value:String(meeting.id),label:meeting.title});}
  const history:Record<number,Awaited<ReturnType<typeof personalTopicHistory>>>={};
  for(const topic of [...backlog,...past])history[topic.id]=await personalTopicHistory(user,topic.id);
  return <div className="mx-auto max-w-wide space-y-6">
    <div className="flex flex-col gap-3 border-b border-subtle pb-5 sm:flex-row sm:items-start sm:justify-between"><div><h1 className="text-2xl font-bold tracking-tight text-primary">Sitzungsbereiche</h1><p className="mt-1 max-w-prose text-sm text-secondary">Sitzungen pro Gremium planen. Freigaben gelten gemeinsam für den gesamten Bereich.</p></div>
    <MeetingDialog primary label="+ Neuer Sitzungsbereich" title="Sitzungsbereich anlegen"><MeetingActionForm action={saveAreaAction.bind(null,null)} submit="Bereich anlegen"><label className="block"><span className="label">Bezeichnung</span><input name="name" className="input" required maxLength={200}/></label><label className="block"><span className="label">Beschreibung</span><textarea name="description" className="input" maxLength={5000}/></label></MeetingActionForm></MeetingDialog></div>
    {!areas.length&&<div className="rounded-xl border border-dashed border-strong bg-surface px-6 py-12 text-center"><span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-200/70"><Icon icon={CalendarDays} size={24}/></span><h2 className="mt-3 text-sm font-semibold text-primary">Dein erster Sitzungsbereich</h2><p className="mx-auto mt-1 max-w-sm text-small text-muted">Lege einen Bereich für dein Gremium an. Darin bündelst du Sitzungen und vergibst die gemeinsamen Freigaben.</p></div>}
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">{areas.map(area=>{const open=rows.filter(m=>m.areaId===area.id&&m.state!=="closed");const next=open.filter(m=>m.startsAt).sort((a,b)=>a.startsAt!.getTime()-b.startsAt!.getTime())[0];return <Link key={area.id} href={`/intern/sitzungen/bereich/${area.id}`} className="card group flex flex-col p-5 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md"><div className="flex items-start gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70"><Icon icon={CalendarDays} size={20}/></span><div className="min-w-0"><h2 className="break-words text-base font-semibold text-primary transition-colors group-hover:text-brand-700">{area.name}</h2><p className="mt-0.5 line-clamp-2 break-words text-small text-muted">{area.description||"Sitzungen und Tagesordnungen dieses Gremiums"}</p></div></div>{next?.startsAt&&<div className="mt-4 flex items-center gap-3 rounded-xl border border-subtle/80 bg-sunken/60 px-3 py-2.5"><span className="flex h-11 w-10 shrink-0 flex-col items-center justify-center rounded-lg border border-subtle bg-surface leading-none shadow-xs"><span className="text-2xs font-semibold uppercase text-brand-700">{next.startsAt.toLocaleDateString("de-DE",{month:"short",timeZone:"Europe/Berlin"}).replace(".","")}</span><span className="mt-0.5 text-base font-bold tabular-nums text-primary">{next.startsAt.toLocaleDateString("de-DE",{day:"2-digit",timeZone:"Europe/Berlin"})}</span></span><span className="min-w-0"><span className="block text-xs text-muted">Nächste Sitzung</span><span className="block truncate text-sm font-medium text-primary">{next.title}</span></span></div>}<div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-xs text-muted"><span>{open.length} offene Sitzungen</span><span className="inline-flex items-center gap-1 font-medium text-link">Bereich öffnen <Icon icon={ArrowRight} size={14}/></span></div></Link>;})}</div>
    <details className="card space-y-4 p-5" open={cardId!=null}><summary className="cursor-pointer text-base font-semibold text-primary">Mein Themenspeicher <span className="ml-2 text-sm font-normal text-muted">{backlog.length+past.length} {backlog.length+past.length===1?"Thema":"Themen"}</span></summary><p className="text-sm text-slate-500">Aktuelle Themen findest du hier, behandelte oder erledigte unter „Vergangene Themen“. Vorschläge an Sitzungen sind eigenständige Einträge; ihren Verlauf siehst du direkt bei deinem Thema.</p>
      <details open={cardId!=null}><summary className="cursor-pointer font-semibold">+ Thema anlegen{cardId!=null?" mit Kartenverknüpfung":""}</summary><div className="mt-4"><MeetingActionForm action={createTopicAction} submit="Thema anlegen">
        {cardId!=null&&<><input type="hidden" name="cardId" value={cardId}/><p className="text-sm text-slate-500">Die Karte bleibt durch ihre Board-Rechte geschützt. Titel und Beschreibung des TOPs werden bewusst separat eingegeben.</p></>}
        <TopicFields editableState={false}/>
      </MeetingActionForm></div></details>
      <h3 className="text-sm font-semibold">Aktuelle Themen</h3>
      {!backlog.length&&<p className="text-sm text-slate-500">Keine aktuellen Themen.</p>}
      {backlog.map(topic=><article key={topic.id} data-personal-topic={topic.id} className="rounded-lg border border-subtle bg-surface p-4"><details><summary className="cursor-pointer break-words font-semibold text-slate-900">{topic.title}{history[topic.id].at(-1)?.state==="withdrawn"&&<span className="ml-2 inline-flex h-6 items-center rounded-md bg-danger-50 px-2 text-xs font-medium text-danger-800 ring-1 ring-inset ring-danger-200">Zurückgezogen</span>}</summary><div className="mt-4 space-y-3"><Link href={`/intern/sitzungen/top/${topic.id}`} aria-label={topic.title} className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline">Thema öffnen <Icon icon={ArrowRight} size={14}/></Link><TopicTrail entries={history[topic.id]} personal/><div className="flex flex-wrap items-start gap-2"><TopicTransferControl id={topic.id} targets={targets} personal/>{history[topic.id].at(-1)?.state==="withdrawn"&&<MeetingActionForm action={resolvePersonalTopicAction.bind(null,topic.id)} compact submit="Als erledigt markieren">{null}</MeetingActionForm>}</div></div></details></article>)}

      <details className="space-y-4 border-t border-slate-200 pt-4"><summary className="cursor-pointer font-semibold">Vergangene Themen <span className="ml-2 text-sm font-normal text-slate-500">{past.length}</span></summary><p className="text-sm text-slate-500">Hier findest du deine behandelten oder als erledigt markierten Themen mit ihrem vollständigen Aktivitätsverlauf.</p>
        {!past.length&&<p className="text-sm text-slate-500">Noch keine vergangenen Themen.</p>}
        {past.map(topic=><article key={topic.id} data-personal-topic={topic.id} className="rounded-lg border border-subtle bg-surface p-4"><details><summary className="cursor-pointer break-words font-semibold text-slate-900">{topic.title}<span className="ml-2 inline-flex h-6 items-center rounded-md bg-success-50 px-2 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200">{topic.resolvedAt?"Erledigt":"Behandelt"}</span></summary><div className="mt-4 space-y-3"><Link href={`/intern/sitzungen/top/${topic.id}`} aria-label={topic.title} className="inline-flex items-center gap-1 text-sm font-medium text-link hover:underline">Thema öffnen <Icon icon={ArrowRight} size={14}/></Link><TopicTrail entries={history[topic.id]} personal/></div></details></article>)}
      </details>
    </details>
  </div>;
}
