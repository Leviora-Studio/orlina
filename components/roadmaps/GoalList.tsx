// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { closestCorners, DndContext, KeyboardSensor, PointerSensor, pointerWithin, useDroppable, useSensor, useSensors, type Announcements, type CollisionDetection, type DragEndEvent, type DragOverEvent, type UniqueIdentifier } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { clsx } from "clsx";
import { ArrowDown, ArrowUp, CalendarDays, GripVertical, ListChecks, MessageSquare, Pencil, Plus } from "lucide-react";
import { createGoalAction, moveGoalAction, moveSectionAction, setGoalStatusAction } from "@/app/intern/vorhaben/actions";
import { Select } from "@/components/Select";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { formatDay, formatPeriod, GOAL_STATUS_OPTIONS, isOverdue, progressOf, progressText, type GoalView, type SectionView } from "@/lib/roadmaps/model";
import { SectionDialog } from "./dialogs";
import { GoalPercent, GoalStatusPill, PersonStack } from "./parts";
import { useRoadmapAction } from "./use-roadmap-action";

/** Schlüssel der Bereiche: Abschnitts-ID oder „none“ für „Ohne Abschnitt“. */
type Key = string;
type Columns = Record<Key, number[]>;
const keyOf = (sectionId: number | null): Key => (sectionId == null ? "none" : String(sectionId));
const dropId = (key: Key) => `section-${key}`;
const instructions = "Drücke die Leertaste zum Aufnehmen, die Pfeiltasten zum Verschieben und erneut die Leertaste zum Ablegen. Mit Escape abbrechen.";

function columnsOf(sections: SectionView[], goals: GoalView[]): Columns {
  const result: Columns = Object.fromEntries([...sections.map((section) => [keyOf(section.id), []]), ["none", []]]);
  for (const goal of goals) (result[keyOf(goal.sectionId)] ?? result.none).push(goal.id);
  return result;
}

// Zeiger: der Bereich unter dem Zeiger zählt; Tastatur: die nächstgelegene Position.
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const rows = hits.filter((hit) => typeof hit.id === "number");
  return rows.length ? rows : hits.length ? hits : closestCorners(args);
};

function GoalRow({ goal, section, roadmapId, today, canEdit, sortable }: { goal: GoalView; section: SectionView | null; roadmapId: number; today: string; canEdit: boolean; sortable: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: goal.id, disabled: !sortable });
  const { pending, run } = useRoadmapAction();
  const overdue = isOverdue(goal, section, today);
  const facts = goal.targetDate || goal.doneOn || goal.stepsTotal > 0 || goal.comments > 0 || overdue;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} data-goal={goal.id} data-live-refresh-block={isDragging || pending}
      className={clsx("relative flex items-start gap-1 bg-surface py-2.5 pl-1 pr-3 sm:items-center sm:pr-4", isDragging && "z-20 rounded-lg shadow-md ring-2 ring-brand-400")}>
      {sortable
        ? <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Verschieben: ${goal.title}`} title="Ziehen zum Sortieren" className="inline-flex h-8 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-disabled hover:bg-neutral-100 hover:text-secondary focus-visible:shadow-focus focus-visible:outline-none active:cursor-grabbing"><Icon icon={GripVertical} /></button>
        : <span className="w-3 shrink-0" />}
      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1 pt-1 sm:pt-0">
          <Link href={`/intern/vorhaben/${roadmapId}/ziel/${goal.id}`} className={clsx("break-words text-sm font-medium hover:text-brand-700 hover:underline", goal.status === "dropped" ? "text-muted line-through" : "text-primary")}>{goal.title}</Link>
          {facts && <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            {overdue && <Badge tone="danger">Überfällig</Badge>}
            {goal.status === "done" && goal.doneOn ? <span>Erreicht am {formatDay(goal.doneOn)}</span> : goal.targetDate && <span className="inline-flex items-center gap-1 tabular-nums" title="Termin"><Icon icon={CalendarDays} size={14} />{formatDay(goal.targetDate)}</span>}
            {goal.stepsTotal > 0 && <span className="inline-flex items-center gap-1 tabular-nums" title="Erledigte Unterpunkte"><Icon icon={ListChecks} size={14} />{goal.stepsDone}/{goal.stepsTotal}</span>}
            {goal.comments > 0 && <span className="inline-flex items-center gap-1 tabular-nums" title="Kommentare"><Icon icon={MessageSquare} size={14} />{goal.comments}</span>}
          </div>}
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3">
          <GoalPercent goal={goal} className="min-w-0 flex-1 max-sm:order-2 sm:w-28 sm:flex-none" />
          {canEdit
            ? <div className="w-36"><Select portal ariaLabel={`Status: ${goal.title}`} value={goal.status} disabled={pending} options={GOAL_STATUS_OPTIONS} onChange={(status) => run(() => setGoalStatusAction(goal.id, status))} /></div>
            : <GoalStatusPill status={goal.status} />}
          <span className="flex min-w-6 justify-end max-sm:order-3 sm:w-16"><PersonStack people={goal.assignees} /></span>
        </div>
      </div>
    </li>
  );
}

/** Schnelles Erfassen: Enter legt an und lässt das Feld für das nächste Ziel offen. */
function QuickAdd({ roadmapId, sectionId, label }: { roadmapId: number; sectionId: number | null; label: string }) {
  const [open, setOpen] = useState(false), [title, setTitle] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const { pending, run } = useRoadmapAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (pending || !title.trim()) return;
    run(() => createGoalAction(roadmapId, { title, sectionId }), { onSuccess: () => { setTitle(""); field.current?.focus(); } });
  }
  if (!open) return <button type="button" onClick={() => setOpen(true)} aria-label={`Ziel hinzufügen: ${label}`} className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-primary focus-visible:shadow-focus focus-visible:outline-none"><Icon icon={Plus} />Ziel hinzufügen</button>;
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 px-3 py-2.5" data-live-refresh-managed data-live-refresh-dirty={title.trim() !== ""}>
      <input ref={field} autoFocus className="input min-w-0 flex-1 basis-48" maxLength={200} aria-label={`Neues Ziel: ${label}`} placeholder="Ziel eingeben und Enter drücken" value={title} onChange={(event) => setTitle(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { setTitle(""); setOpen(false); } }} />
      <button type="submit" className="btn-primary" disabled={pending || !title.trim()}>Hinzufügen</button>
      <button type="button" className="btn-ghost" onClick={() => { setTitle(""); setOpen(false); }}>Fertig</button>
    </form>
  );
}

function SectionCard({ id, section, title, goals, allGoals, index, count, props }: { id: Key; section: SectionView | null; title: string; goals: GoalView[]; allGoals: GoalView[]; index: number; count: number; props: GoalListProps }) {
  const { roadmapId, today, canEdit, filtered } = props;
  const { setNodeRef, isOver } = useDroppable({ id: dropId(id), disabled: !canEdit || filtered });
  const [editing, setEditing] = useState(false);
  const { pending, run } = useRoadmapAction();
  const period = section && formatPeriod(section.startsOn, section.endsOn), progress = progressOf(allGoals);
  const current = section?.startsOn && section.endsOn && section.startsOn <= today && section.endsOn >= today;
  const iconButton = "inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-neutral-100 hover:text-primary focus-visible:shadow-focus focus-visible:outline-none disabled:opacity-30";
  return (
    <section ref={setNodeRef} aria-label={title} className={clsx("card overflow-hidden", isOver && "ring-2 ring-brand-300")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-subtle bg-sunken/55 py-2 pl-4 pr-2">
        <div className="min-w-0 flex-1 py-1">
          <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-primary"><span className="min-w-0 break-words">{title}</span>{current && <Badge tone="brand">Aktuell</Badge>}</h2>
          <p className="mt-0.5 text-xs text-muted">{[period, allGoals.length ? progressText(progress) : "", progress.total ? `${progress.percent} %` : ""].filter(Boolean).join(" · ") || "Noch keine Ziele"}</p>
        </div>
        {canEdit && section && <div className="flex items-center">
          <button type="button" className={iconButton} disabled={index === 0 || pending} aria-label={`Abschnitt nach oben: ${title}`} title="Nach oben" onClick={() => run(() => moveSectionAction(roadmapId, section.id, "up"))}><Icon icon={ArrowUp} /></button>
          <button type="button" className={iconButton} disabled={index === count - 1 || pending} aria-label={`Abschnitt nach unten: ${title}`} title="Nach unten" onClick={() => run(() => moveSectionAction(roadmapId, section.id, "down"))}><Icon icon={ArrowDown} /></button>
          <button type="button" className={iconButton} aria-label={`Abschnitt bearbeiten: ${title}`} title="Bearbeiten" onClick={() => setEditing(true)}><Icon icon={Pencil} /></button>
        </div>}
      </div>
      <SortableContext items={goals.map((goal) => goal.id)} strategy={verticalListSortingStrategy}>
        <ul className="divide-y divide-subtle">
          {goals.map((goal) => <GoalRow key={goal.id} goal={goal} section={section} roadmapId={roadmapId} today={today} canEdit={canEdit} sortable={canEdit && !filtered} />)}
        </ul>
      </SortableContext>
      {!goals.length && !canEdit && <p className="px-4 py-3 text-sm text-muted">Noch keine Ziele in diesem Abschnitt.</p>}
      {canEdit && !filtered && <div className={goals.length ? "border-t border-subtle" : undefined}><QuickAdd roadmapId={roadmapId} sectionId={section?.id ?? null} label={title} /></div>}
      {editing && section && <SectionDialog roadmapId={roadmapId} section={section} goalCount={allGoals.length} onClose={() => setEditing(false)} />}
    </section>
  );
}

export type GoalListProps = { roadmapId: number; sections: SectionView[]; goals: GoalView[]; visible: Set<number>; filtered: boolean; today: string; canEdit: boolean };

export function GoalList(props: GoalListProps) {
  const { sections, goals, visible, filtered } = props;
  const server = useMemo(() => columnsOf(sections, goals), [sections, goals]);
  const [columns, setColumns] = useState(server);
  const dragging = useRef(false);
  const { run } = useRoadmapAction();
  const byId = new Map(goals.map((goal) => [goal.id, goal]));
  // Serverstand übernehmen, aber nicht mitten im Ziehen.
  useEffect(() => { if (!dragging.current) setColumns(server); }, [server]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));

  const areas = [...sections.map((section) => ({ key: keyOf(section.id), section: section as SectionView | null, title: section.name })), { key: "none", section: null, title: sections.length ? "Ohne Abschnitt" : "Ziele" }];
  const find = (id: UniqueIdentifier): Key | undefined => typeof id === "string" ? areas.find((area) => dropId(area.key) === id)?.key : Object.keys(columns).find((key) => columns[key].includes(id));
  const titleOf = (id: UniqueIdentifier) => byId.get(Number(id))?.title ?? "Ziel";
  const areaTitle = (id: UniqueIdentifier) => areas.find((area) => area.key === find(id))?.title ?? "";

  function onDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    const from = find(active.id), to = find(over.id), id = Number(active.id);
    if (!from || !to || from === to) return;
    setColumns((current) => {
      const target = current[to].filter((entry) => entry !== id), index = typeof over.id === "number" ? target.indexOf(over.id) : -1;
      target.splice(index < 0 ? target.length : index, 0, id);
      return { ...current, [from]: current[from].filter((entry) => entry !== id), [to]: target };
    });
  }
  function onDragEnd({ active, over }: DragEndEvent) {
    dragging.current = false;
    const id = Number(active.id), key = find(id);
    if (!over || !key) { setColumns(server); return; }
    const list = columns[key], from = list.indexOf(id), to = typeof over.id === "number" ? list.indexOf(over.id) : from;
    const next = to >= 0 && to !== from ? arrayMove(list, from, to) : list;
    if (server[key]?.join() === next.join()) return;
    setColumns({ ...columns, [key]: next });
    run(() => moveGoalAction(id, key === "none" ? null : Number(key), next), { rollback: () => setColumns(server) });
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${titleOf(active.id)} aufgenommen.`,
    onDragOver: ({ active, over }) => over ? `${titleOf(active.id)} über ${typeof over.id === "number" && over.id !== active.id ? titleOf(over.id) : areaTitle(over.id)}.` : undefined,
    onDragEnd: ({ active }) => `${titleOf(active.id)} abgelegt in ${areaTitle(active.id)}.`,
    onDragCancel: ({ active }) => `Verschieben abgebrochen. ${titleOf(active.id)} bleibt an seinem Platz.`,
  };

  const shown = areas.map((area) => ({ ...area, all: (columns[area.key] ?? []).flatMap((id) => byId.get(id) ?? []) }))
    // „Ohne Abschnitt“ nur zeigen, wenn dort etwas steht oder es gar keine Abschnitte gibt.
    .filter((area) => area.key !== "none" || !sections.length || area.all.length > 0)
    .map((area) => ({ ...area, goals: filtered ? area.all.filter((goal) => visible.has(goal.id)) : area.all }))
    .filter((area) => !filtered || area.goals.length > 0);
  return (
    <DndContext id={`dnd-goals-${props.roadmapId}`} sensors={sensors} collisionDetection={collision} onDragStart={() => { dragging.current = true; }} onDragOver={onDragOver} onDragEnd={onDragEnd} onDragCancel={() => { dragging.current = false; setColumns(server); }} accessibility={{ announcements, screenReaderInstructions: { draggable: instructions } }}>
      <div className="space-y-4">
        {shown.map((area) => <SectionCard key={area.key} id={area.key} section={area.section} title={area.title} goals={area.goals} allGoals={area.all} index={sections.findIndex((section) => section.id === area.section?.id)} count={sections.length} props={props} />)}
      </div>
    </DndContext>
  );
}
