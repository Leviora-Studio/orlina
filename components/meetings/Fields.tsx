// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { MeetingDateTimeField } from "./DateTimeField";
import { Select } from "@/components/Select";
import { Icon } from "@/components/ui/Icon";
import { ChevronRight } from "lucide-react";
import { meetingStates, topicKinds, topicStates, berlinInputDate } from "@/lib/meetings/validation";
import type { meetings, meetingTopics } from "@/lib/db/schema";
export function MeetingFields({ meeting, areaId }: { meeting?: typeof meetings.$inferSelect; areaId?: number }) {
  return <>
    <input type="hidden" name="areaId" value={meeting?.areaId??areaId}/ >
    {meeting && <input type="hidden" name="revision" value={meeting.revision} />}
    <label className="block"><span className="label">Titel</span><input name="title" className="input" required maxLength={200} defaultValue={meeting?.title} /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="label">Sitzungsleitung</span><input name="chair" className="input" maxLength={200} defaultValue={meeting?.chair} /></label>
      <MeetingDateTimeField name="startsAt" label="Beginn (Europe/Berlin)" initial={berlinInputDate(meeting?.startsAt??null)}/>
      <MeetingDateTimeField name="submissionDeadline" label="Einreichungsfrist (Europe/Berlin)" initial={berlinInputDate(meeting?.submissionDeadline??null)}/>
    </div>
    <label className="block"><span className="label">Ort oder Videokonferenz-Link</span><input name="location" className="input" maxLength={500} defaultValue={meeting?.location} /></label>
    <div><label className="label">Sitzungsstatus</label><Select portal name="state" ariaLabel="Sitzungsstatus" defaultValue={meeting?.state ?? "planning"} options={Object.entries(meetingStates).map(([value,label]) => ({ value,label }))} /></div>
  </>;
}
export function TopicFields({ topic, manage = false, editableState = true, parentOptions, inheritedConfidential=false, planning=false }: { topic?: typeof meetingTopics.$inferSelect; manage?: boolean; editableState?: boolean; parentOptions?: {value:string;label:string}[]; inheritedConfidential?:boolean; planning?:boolean }) {
  return <>
    {planning&&<div><label className="label">Tagesordnungsbereich</label><Select portal name="section" ariaLabel="Tagesordnungsbereich" defaultValue={topic?.section??"public"} options={(topic?.isMiscellaneous?[{value:"public",label:"Öffentlich (Sonstiges bleibt letzter TOP)"}]:[{value:"opening",label:"Begrüßung und Regularien"},{value:"public",label:"Öffentlich"},{value:"non_public",label:"Nicht öffentlich"}])}/><p className="mt-1 text-xs text-slate-500">Unter-TOPs übernehmen den Bereich ihres Haupt-TOPs. Die Sitzungsrechte gelten für beide Bereiche.</p></div>}
    {(topic?.isFinanceItem||topic?.isFinanceTopic||topic?.isMiscellaneous)&&<input type="hidden" name="parentId" value={topic.parentId??""}/>}
    {parentOptions&&!topic?.isFinanceItem&&!topic?.isFinanceTopic&&!topic?.isMiscellaneous&&<div><label className="label">Einplanen als</label><Select portal name="parentId" ariaLabel="Einplanen als" defaultValue={topic?.parentId?String(topic.parentId):""} options={[{value:"",label:"Eigenständiger Haupt-TOP"},...parentOptions]}/><p className="mt-1 text-xs text-slate-500">Eine Zuordnung plant den TOP unter dem ausgewählten Haupt-TOP ein.</p></div>}
    <div><label className="block"><span className="label">TOP-Titel</span><input name="title" className="input" required maxLength={200} defaultValue={topic?.title} readOnly={topic?.isFinanceItem} /></label><p className="mt-1 text-xs text-slate-500">{topic?.isFinanceItem?"Antragsnummer und Titel werden beim Anzeigen direkt aus der Karte übernommen. Kartenrechte bleiben dabei wirksam.":"Eigenständig formulieren: Diesen Inhalt sehen alle für den TOP berechtigten Sitzungsteilnehmer."}</p></div>
    <label className="block"><span className="label">Beschreibung</span><textarea aria-label="Beschreibung" name="description" className="input" rows={3} maxLength={10000} defaultValue={topic?.description} /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <div><label className="label">Art</label><Select portal name="kind" ariaLabel="Art" defaultValue={topic?.kind ?? "discussion"} options={Object.entries(topicKinds).map(([value,label]) => ({ value,label }))} /></div>
      <label className="block"><span className="label">Geplante Dauer (Minuten)</span><input name="durationMinutes" type="number" min={1} max={480} className="input" defaultValue={topic?.durationMinutes ?? 10} required /></label>
    </div>
    <details className="group/extra rounded-lg border border-subtle p-3" open={!!topic?.presenter||!!topic?.motion}><summary className="flex cursor-pointer list-none items-start gap-2 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={16} className="mt-0.5 shrink-0 text-muted transition-transform duration-fast group-open/extra:rotate-90"/><span className="min-w-0">Vortragende Person & Beschlussvorschlag (optional)</span></summary><div className="mt-4 space-y-4"><label className="block"><span className="label">Verantwortliche / Vortragende Person</span><input name="presenter" className="input" maxLength={200} defaultValue={topic?.presenter} /></label>
    <label className="block"><span className="label">Beschlussvorschlag</span><textarea aria-label="Beschlussvorschlag" name="motion" className="input" rows={3} maxLength={10000} defaultValue={topic?.motion} /></label>{topic?.isFinanceItem&&<p className="text-xs text-slate-500">Kartenfeld-Platzhalter wie {"{{requested_amount}}"} werden beim Anzeigen und Exportieren mit den aktuellen freigegebenen Kartenwerten ersetzt. Du kannst den Vorschlag für diesen TOP anpassen.</p>}</div></details>
    {editableState && <><div><label className="label">TOP-Status</label><Select portal name="state" ariaLabel="TOP-Status" defaultValue={topic?.state ?? "proposed"} options={Object.entries(topicStates).map(([value,label]) => ({ value,label }))} /></div>
    {topic&&<label className="block"><span className="label">Ergebnis / kurze Notiz</span><textarea aria-label="Ergebnis / kurze Notiz" name="outcome" className="input" rows={3} maxLength={10000} defaultValue={topic?.outcome} /></label>}</>}
    {manage && <label className="flex items-start gap-2 text-sm"><input name="confidential" type="checkbox" defaultChecked={topic?.confidential} className="mt-1" />Vertraulich: nur Eigentümer und Admins dürfen diesen TOP und seine Unterlagen sehen.</label>}
    {(topic?.confidential||inheritedConfidential) && <label className="flex items-start gap-2 text-sm"><input name="confirmDisclosure" type="checkbox" className="mt-1" />Wenn ich den Vertraulichkeitsschutz aufhebe oder einen geschützten Unter-TOP herauslöse, gebe ich die betroffenen Inhalte einschließlich Unter-TOPs und Unterlagen für sämtliche Sitzungsteilnehmer frei.</label>}
  </>;
}
