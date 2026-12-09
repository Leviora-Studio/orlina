// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Icon } from "@/components/ui/Icon";
import { CalendarDays, ChevronRight, Settings } from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import Link from "next/link";
import { MeetingDialog } from "@/components/meetings/Dialog";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { accessibleMeetings, areaAccessLevel, canConfigureAreaSettings, requireArea } from "@/lib/meetings/access";
import { meetingStates } from "@/lib/meetings/validation";
import { formatDateTime } from "@/lib/dates";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { MeetingFields } from "@/components/meetings/Fields";
import { saveMeetingAction } from "../../actions";
export default async function MeetingAreaPage({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser();const id=parseApiId((await params).id);if(!id)notFound();
  const area=await requireArea(user,id).catch(()=>null);if(!area)notFound();
  const writer=await areaAccessLevel(user,area)==="write";const manager=await canConfigureAreaSettings(user,area);
  const meetings=(await accessibleMeetings(user)).filter(m=>m.areaId===id);
  const upcoming=meetings.filter(m=>!["closed","held"].includes(m.state)).sort((a,b)=>(a.startsAt?.getTime()??Infinity)-(b.startsAt?.getTime()??Infinity)||b.id-a.id);
  const past=meetings.filter(m=>["closed","held"].includes(m.state));
  return <div className="mx-auto max-w-detail space-y-8"><div><BackLink href="/intern/sitzungen">Sitzungsbereiche</BackLink>
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0"><h1 className="break-words text-2xl font-bold text-primary">{area.name}</h1>{area.description&&<p className="mt-1 max-w-prose whitespace-pre-wrap break-words text-sm text-secondary">{area.description}</p>}</div><div className="flex flex-wrap gap-2">{manager&&<Link className="btn-secondary max-w-full h-auto min-h-9 py-2 whitespace-normal" href={`/intern/sitzungen/bereich/${id}/einstellungen`}><Icon icon={Settings}/>Bereichseinstellungen</Link>}
    {writer&&<MeetingDialog primary label="+ Neue Sitzung" title="Sitzung anlegen"><MeetingActionForm action={saveMeetingAction.bind(null,null)} submit="Sitzung anlegen"><MeetingFields areaId={id}/></MeetingActionForm></MeetingDialog>}</div></div></div>
    {[{title:"Anstehende Sitzungen",items:upcoming},{title:"Vergangene Sitzungen",items:past}].map(group=><section key={group.title} className="space-y-3"><div className="flex items-center gap-2"><h2 className="text-lg font-semibold text-primary">{group.title}</h2><span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold tabular-nums text-secondary">{group.items.length}</span></div>{!group.items.length?<p className="rounded-lg border border-dashed border-strong px-5 py-6 text-center text-sm text-muted">{group.title==="Anstehende Sitzungen"?"Noch keine anstehenden Sitzungen.":"Hier erscheinen durchgeführte und abgeschlossene Sitzungen."}</p>:<div className="card divide-y divide-subtle overflow-hidden">{group.items.map(meeting=><Link className="group flex items-center gap-4 px-4 py-3.5 transition-colors duration-fast hover:bg-surface-hover" key={meeting.id} href={`/intern/sitzungen/${meeting.id}`}><span className="flex h-12 w-11 shrink-0 flex-col items-center justify-center rounded-lg border border-subtle bg-surface leading-none">{meeting.startsAt?<><span className="text-2xs font-semibold uppercase text-brand-700">{meeting.startsAt.toLocaleDateString("de-DE",{month:"short",timeZone:"Europe/Berlin"}).replace(".","")}</span><span className="mt-0.5 text-base font-semibold tabular-nums text-primary">{meeting.startsAt.toLocaleDateString("de-DE",{day:"2-digit",timeZone:"Europe/Berlin"})}</span></>:<Icon icon={CalendarDays} className="text-muted"/>}</span><div className="min-w-0 flex-1"><h3 className="break-words text-sm font-semibold text-primary group-hover:text-brand-700">{meeting.title}</h3><p className="mt-0.5 break-words text-small text-muted">{meeting.startsAt?formatDateTime(meeting.startsAt):"Termin noch offen"}{meeting.location?` · ${meeting.location}`:""}</p></div><span className="hidden shrink-0 rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-secondary sm:inline-flex">{meetingStates[meeting.state]}</span><span className="sr-only">Sitzung öffnen</span><Icon icon={ChevronRight} className="shrink-0 text-disabled"/></Link>)}</div>}</section>)}
    {!meetings.length&&<p className="text-sm text-muted">In diesem Bereich gibt es noch keine Sitzungen.</p>}
  </div>;
}
