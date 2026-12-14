// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { Icon } from "@/components/ui/Icon";
import { ArrowRight, Banknote, ChevronRight, ChevronsDownUp, ChevronsUpDown, Clock, EyeOff, GripVertical, Paperclip, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { reorderTopicsAction } from "@/app/intern/sitzungen/actions";
import { agendaTopics, agendaSections, agendaSectionLabels, type AgendaSettings, type AgendaSection } from "@/lib/meetings/agenda";
import { topicKinds,topicStates } from "@/lib/meetings/validation";
type AgendaItem = { isFinanceItem?:boolean;motion?:string; isMiscellaneous?:boolean; section?:AgendaSection; transferred?:boolean; isFinanceTopic?:boolean; documentCount?:number; parentId: number|null; position:number;state:string;id: number; title: string; durationMinutes: number; kind: keyof typeof topicKinds; confidential: boolean; presenter: string };
type Fold = { count: number; collapsed: boolean; toggle: () => void };
const RED_STATES = ["deferred","withdrawn"];
function AgendaRow({ item, number, time, editable, showGrip, actions, trail, fold }: { item: AgendaItem; number: string; time: string; editable: boolean; showGrip: boolean; actions?:React.ReactNode; trail?:React.ReactNode; fold?: Fold }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: item.id, disabled: !editable||item.transferred||item.isMiscellaneous });
  const sub = item.parentId!=null, red = RED_STATES.includes(item.state);
  // „Eingeplant“ ist der Normalfall auf der Tagesordnung; die Pill erscheint nur bei abweichendem Status (vertagt/zurückgezogen rot).
  const showState = item.state!=="scheduled" || item.transferred;
  return <li data-live-refresh-block={isDragging} ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`relative flex flex-wrap items-start gap-1.5 px-2 py-3 transition-colors duration-fast first:rounded-t-xl last:rounded-b-xl sm:gap-2 sm:px-3 ${isDragging?"z-10 rounded-xl bg-surface shadow-md ring-2 ring-brand-400":"hover:bg-surface-hover"} ${sub?"bg-sunken/40":""}`}>
    {showGrip&&<div className="flex w-7 shrink-0 justify-center">{editable&&!item.transferred&&!item.isMiscellaneous ? <button type="button" {...attributes} {...listeners} aria-label={`TOP ${number} verschieben`} title="Ziehen oder mit Leertaste und Pfeiltasten verschieben" className="inline-flex h-7 w-7 cursor-grab touch-none items-center justify-center rounded-md text-disabled transition-colors duration-fast hover:bg-neutral-100 hover:text-secondary focus-visible:shadow-focus focus-visible:outline-none active:cursor-grabbing"><Icon icon={GripVertical}/></button> : <span className="h-7 w-7" aria-hidden="true"/>}</div>}
    <div aria-hidden="true" className={`flex shrink-0 flex-col items-end pt-1 leading-tight ${sub?"w-14 sm:w-24":"w-9 sm:w-12"}`}><span className={`font-mono tabular-nums ${sub?"text-xs text-muted":"text-sm font-semibold text-primary"}`}>{number}</span>{time&&<span className="mt-1 text-2xs tabular-nums text-muted">{time}</span>}</div>
    <div className="min-w-0 flex-1 pl-1.5 sm:pl-2">
        <div className="flex min-w-0 items-start gap-1">{!sub&&!fold&&<span className="-ml-1 h-6 w-6 shrink-0" aria-hidden="true"/>}{fold&&<button type="button" onClick={fold.toggle} aria-expanded={!fold.collapsed} aria-label={`Unter-TOPs von TOP ${number} ${fold.collapsed?"einblenden":"ausblenden"}`} title={fold.collapsed?"Unter-TOPs einblenden":"Unter-TOPs ausblenden"} className="-ml-1 mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-neutral-100 hover:text-primary focus-visible:shadow-focus focus-visible:outline-none"><Icon icon={ChevronRight} size={16} className={`transition-transform duration-fast ${fold.collapsed?"":"rotate-90"}`}/></button>}<Link href={`/intern/sitzungen/top/${item.id}`} className={`min-w-0 break-words pt-0.5 text-sm leading-snug ${sub?"font-medium":"font-semibold"} ${red?"text-secondary":"text-primary"} hover:text-brand-700`}><span className="sr-only">TOP {number}: </span>{item.title}</Link></div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
          <span className="inline-flex items-center gap-1 tabular-nums"><Icon icon={Clock} size={12}/>{item.durationMinutes} Min.</span>
          <span>{topicKinds[item.kind]}</span>
          {item.presenter && <span className="inline-flex min-w-0 max-w-full items-center gap-1"><Icon icon={UserRound} size={12} className="shrink-0"/><span className="min-w-0 [overflow-wrap:anywhere]">{item.presenter}</span></span>}
          {!!item.documentCount&&<Link href={`/intern/sitzungen/top/${item.id}#unterlagen`} className="inline-flex items-center gap-1 font-medium text-link hover:underline"><Icon icon={Paperclip} size={12}/>{item.documentCount} Unterlage{item.documentCount===1?"":"n"}</Link>}
          {item.isMiscellaneous&&<span>Immer letzter TOP</span>}
          {item.confidential && <span className="inline-flex h-5 items-center gap-1 rounded-md bg-locked-50 px-1.5 font-medium text-locked-800 ring-1 ring-inset ring-locked-200"><Icon icon={EyeOff} size={12}/>Vertraulich</span>}
          {fold?.collapsed&&<button type="button" onClick={fold.toggle} className="font-medium text-link hover:underline">{fold.count} Unter-TOP{fold.count===1?"":"s"} ausgeblendet</button>}
        </p>
        {showState&&<p className={`mt-2 inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${red?"bg-danger-50 text-red-700":item.state==="treated"?"bg-success-50 text-success-800":"bg-neutral-100 text-secondary"}`}><span className={`h-1.5 w-1.5 rounded-full ${red?"bg-danger-600":item.state==="treated"?"bg-success-600":"bg-neutral-400"}`} aria-hidden/>{topicStates[item.state as keyof typeof topicStates]}{item.transferred?" · Weitergegeben":""}</p>}
        {item.isFinanceTopic&&<div><Link href={`/intern/sitzungen/top/${item.id}`} className="mt-2 inline-flex h-7 items-center gap-1.5 rounded-md bg-brand-50 px-2.5 text-xs font-semibold text-brand-800 ring-1 ring-inset ring-brand-200 hover:bg-brand-100"><Icon icon={Banknote} size={14}/>{editable?"Finanzanträge einplanen":"Finanzanträge ansehen"}<Icon icon={ArrowRight} size={14}/></Link></div>}
        {item.isFinanceItem&&item.motion&&<div className="mt-2 rounded-lg border border-subtle bg-neutral-50 px-3 py-2 text-sm"><p className="text-xs font-medium text-muted">Beschlussvorschlag</p><p className="mt-0.5 whitespace-pre-wrap break-words">{item.motion}</p></div>}
        {trail&&<div className="mt-2">{trail}</div>}
    </div>
    {actions&&<div className={`mt-1 flex w-full min-w-0 flex-wrap items-start gap-2 sm:ml-2 sm:mt-0 sm:w-auto sm:shrink-0 sm:flex-nowrap ${showGrip?"pl-8 sm:pl-0":""}`}>{actions}</div>}
  </li>;
}
export function Agenda({ items, meetingId, revision, editable, startsAt, actions={}, trails={}, settings={} }: { items: AgendaItem[]; meetingId: number; revision: number; editable: boolean; startsAt: string | null; actions?:Record<number,React.ReactNode>; trails?:Record<number,React.ReactNode>; settings?:AgendaSettings }) {
  const [rows,setRows] = useState(items), [error,setError] = useState(""), [saving,setSaving] = useState(false);
  const router = useRouter();
  useEffect(() => setRows(items), [items]);
  // Collapsed main TOPs (hide their sub-TOPs) — a per-viewer display preference per meeting.
  const storageKey = `orlina:agenda-collapsed:${meetingId}`;
  const [collapsed,setCollapsed] = useState<Set<number>>(new Set());
  useEffect(() => { try { const raw = localStorage.getItem(storageKey); setCollapsed(new Set(raw ? (JSON.parse(raw) as unknown[]).filter((id): id is number => Number.isInteger(id)) : [])); } catch { setCollapsed(new Set()); } }, [storageKey]);
  function saveCollapsed(next: Set<number>) { setCollapsed(next); try { localStorage.setItem(storageKey, JSON.stringify([...next])); } catch {} }
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  async function end(event: DragEndEvent) {
    if (!event.over || event.over.id === event.active.id || saving) return;
    const source=rows.find(row=>row.id===event.active.id),target=rows.find(row=>row.id===event.over!.id);
    if(!source||!target||source.isMiscellaneous)return;
    if(source.section!==target.section){setError("TOPs werden innerhalb ihres Bereichs sortiert. Den Bereich kannst du im TOP ändern.");return;}
    let next:AgendaItem[];
    if(source.parentId==null){
      const roots=rows.filter(row=>row.parentId==null&&row.section===source.section);let targetRoot=target.parentId??target.id;
      const sourceIndex=roots.findIndex(row=>row.id===source.id);
      if(targetRoot===source.id&&event.activatorEvent.type==="keydown")targetRoot=roots[Math.max(0,Math.min(roots.length-1,sourceIndex+(event.delta.y>=0?1:-1)))].id;
      if(targetRoot===source.id)return;
      const moved=arrayMove(roots,sourceIndex,roots.findIndex(row=>row.id===targetRoot)).flatMap(root=>[root,...rows.filter(row=>row.parentId===root.id)]);
      let index=0;next=rows.map(row=>row.section===source.section?moved[index++]:row);
    }else{
      if(source.parentId!==target.parentId){setError("Unter-TOPs werden innerhalb ihres Haupt-TOPs sortiert. Die Zuordnung kannst du im TOP ändern.");return;}
      const siblings=rows.filter(row=>row.parentId===source.parentId);
      const ordered=arrayMove(siblings,siblings.findIndex(row=>row.id===source.id),siblings.findIndex(row=>row.id===target.id));
      let index=0;next=rows.map(row=>row.parentId===source.parentId?ordered[index++]:row);
    }
    next=agendaTopics(next.map((row,index)=>({...row,position:index})),settings).map((row,index)=>({...row,position:index}));
    setRows(next);setSaving(true);setError("");
    try { const result = await reorderTopicsAction(meetingId,next.map(row=>row.id),revision); if (result.error) {setRows(items);setError(result.error);} router.refresh(); }
    catch {setRows(items);setError("Die Reihenfolge konnte nicht gespeichert werden.");}
    finally {setSaving(false);}
  }
  let elapsed = 0;
  const total = rows.reduce((sum,row)=>sum+row.durationMinutes,0);
  const ordered = agendaTopics(rows,settings);
  // Only sub-TOPs shown under their main TOP fold away; standalone ones (parent not on the agenda) stay.
  const shownIds = new Set(ordered.map(item=>item.id));
  const childCount = new Map<number,number>();
  for (const item of ordered) if (item.parentId!=null && shownIds.has(item.parentId)) childCount.set(item.parentId,(childCount.get(item.parentId)??0)+1);
  const isHidden = (item: AgendaItem) => item.parentId!=null && shownIds.has(item.parentId) && collapsed.has(item.parentId);
  const parents = [...childCount.keys()];
  const allCollapsed = parents.length>0 && parents.every(id=>collapsed.has(id));
  const toggle = (id: number) => { const next = new Set(collapsed); if (next.has(id)) next.delete(id); else next.add(id); saveCollapsed(next); };
  const endTime = startsAt ? new Date(new Date(startsAt).getTime()+total*60000).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"}) : "";
  return <div data-live-refresh-block={saving} className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-secondary"><span className="font-medium tabular-nums text-primary">{rows.length} TOP{rows.length===1?"":"s"} · {total} Minuten geplant</span>{startsAt&&<span className="tabular-nums"> · Voraussichtliches Ende: {endTime} Uhr</span>}</p>
      {parents.length>0&&<button type="button" onClick={()=>saveCollapsed(allCollapsed?new Set():new Set(parents))} className="btn-ghost -mr-2"><Icon icon={allCollapsed?ChevronsUpDown:ChevronsDownUp}/>{allCollapsed?"Alle Unter-TOPs einblenden":"Alle Unter-TOPs ausblenden"}</button>}
    </div>
    {!rows.length && <p className="rounded-lg border border-dashed border-strong px-6 py-10 text-center text-sm text-muted">Noch keine Tagesordnungspunkte eingeplant.</p>}
    <DndContext id={`agenda-${meetingId}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={end}><SortableContext items={ordered.filter(row=>!isHidden(row)).map(row=>row.id)} strategy={verticalListSortingStrategy}>
      {agendaSections(settings).map(section=>{const sectionItems=ordered.filter(item=>item.section===section);return <section key={section} aria-label={agendaSectionLabels[section]} className="space-y-2"><h3 className="flex items-center justify-between gap-3 px-1 text-sm font-semibold text-primary"><span className="flex items-center gap-2">{agendaSectionLabels[section]}<span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold tabular-nums text-secondary">{sectionItems.length}</span></span><span className="text-xs font-normal tabular-nums text-muted">{sectionItems.reduce((sum,item)=>sum+item.durationMinutes,0)} Min.</span></h3>
        {sectionItems.length?<ol className="divide-y divide-subtle rounded-xl border border-subtle bg-surface">
        {sectionItems.map(item=>{ const time=startsAt?new Date(new Date(startsAt).getTime()+elapsed*60000).toLocaleTimeString("de-DE",{timeZone:"Europe/Berlin",hour:"2-digit",minute:"2-digit"}):"";elapsed+=item.durationMinutes;if(isHidden(item))return null;const count=childCount.get(item.id);return <AgendaRow key={item.id} item={item} number={item.number} time={time} editable={editable&&!saving} showGrip={editable} actions={actions[item.id]} trail={trails[item.id]} fold={count?{count,collapsed:collapsed.has(item.id),toggle:()=>toggle(item.id)}:undefined}/>;})}
      </ol>:<p className="rounded-xl border border-dashed border-subtle px-4 py-3 text-small text-muted">Keine TOPs in diesem Bereich eingeplant.</p>}</section>;})}
    </SortableContext></DndContext>
    {editable && <p className="text-xs text-muted">Zeiten beziehen sich auf die sichtbaren TOPs einschließlich Unter-TOPs. Am Griff ziehen oder mit Leertaste und Pfeiltasten sortieren; Haupt-TOPs nehmen ihre Unter-TOPs mit.</p>}
    {saving && <p role="status" className="text-sm text-slate-500">Reihenfolge wird gespeichert …</p>}{error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
