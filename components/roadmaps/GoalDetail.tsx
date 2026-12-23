// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { clsx } from "clsx";
import { Flag, GripVertical, Pencil, X } from "lucide-react";
import { addCommentAction, addStepAction, deleteCommentAction, moveGoalAction, removeStepAction, reorderStepsAction, setGoalAssigneesAction, setGoalDateAction, setGoalProgressAction, setGoalStatusAction, updateGoalTextAction, updateStepAction } from "@/app/intern/vorhaben/actions";
import { Avatar } from "@/components/Avatar";
import { DatePicker } from "@/components/DatePicker";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { Modal } from "@/components/Modal";
import { MultiSelect } from "@/components/MultiSelect";
import { Select } from "@/components/Select";
import { ConfirmError, ConfirmFooter } from "@/components/ui/ConfirmParts";
import { Icon } from "@/components/ui/Icon";
import { GOAL_STATUS_OPTIONS, type GoalStatus, type RoadmapPerson, type SectionView } from "@/lib/roadmaps/model";
import type { CommentView, StepView } from "@/lib/roadmaps/query";
import { personOptions, sectionOptions } from "./dialogs";
import { useRoadmapAction } from "./use-roadmap-action";

type GoalText = { id: number; title: string; description: string; result: string; revision: number };

/** Titel/Beschreibung und Ergebnis haben eigene Dialoge, speichern aber über dieselbe revisionsgeprüfte Aktion. */
export function GoalTextButtons({ goal }: { goal: GoalText }) {
  const [draft, setDraft] = useState<GoalText | null>(null), [mode, setMode] = useState<"text" | "result">("text"), [error, setError] = useState("");
  const { pending, run } = useRoadmapAction();
  const resultLabel = goal.result ? "Ergebnis bearbeiten" : "Ergebnis eintragen";
  function open(next: "text" | "result") { setError(""); setMode(next); setDraft(goal); }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setError("");
    run(() => updateGoalTextAction(draft.id, { title: draft.title, description: draft.description, result: draft.result }, draft.revision), { onError: setError, onSuccess: () => setDraft(null) });
  }
  return <>
    <button type="button" className="btn-secondary" onClick={() => open("result")}><Icon icon={Flag} />{resultLabel}</button>
    <button type="button" className="btn-secondary" onClick={() => open("text")}><Icon icon={Pencil} />Bearbeiten</button>
    {draft && <Modal portal manageFocus open onClose={() => setDraft(null)} title={mode === "result" ? resultLabel : "Ziel bearbeiten"}>
      <form onSubmit={submit} noValidate>
        <div className="space-y-4">
          {mode === "result"
            ? <div><label htmlFor="edit-result" className="label">Was wurde daraus?</label><textarea id="edit-result" className="input" autoFocus rows={6} maxLength={10000} value={draft.result} onChange={(event) => setDraft({ ...draft, result: event.target.value })} /><p className="mt-1.5 text-small text-muted">Hilft später beim Rechenschaftsbericht und steht im PDF. Der Status ändert sich dadurch nicht.</p></div>
            : <>
              <div><label htmlFor="edit-title" className="label">Titel</label><input id="edit-title" className="input" maxLength={200} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></div>
              <div><label htmlFor="edit-description" className="label">Beschreibung</label><textarea id="edit-description" className="input" rows={6} maxLength={10000} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></div>
            </>}
          {error && <ConfirmError>{error}</ConfirmError>}
        </div>
        <ConfirmFooter><button type="button" className="btn-secondary" onClick={() => setDraft(null)}>Abbrechen</button><button type="submit" disabled={pending} className="btn-primary">Speichern</button></ConfirmFooter>
      </form>
    </Modal>}
  </>;
}

/** Speichert beim Verlassen des Felds oder mit Enter; Escape verwirft die Eingabe. */
function PercentField({ goalId, status, progress }: { goalId: number; status: GoalStatus; progress: number }) {
  const [draft, setDraft] = useState<string | null>(null), [error, setError] = useState("");
  const { pending, run } = useRoadmapAction();
  const done = status === "done";
  function save() {
    if (draft === null || pending) return;
    const text = draft.replace("%", "").trim(), value = Number(text || 0);
    if (!/^\d*$/.test(text) || value > 100) { setError("Bitte eine ganze Zahl zwischen 0 und 100 eingeben."); return; }
    if (value === progress) { setDraft(null); setError(""); return; }
    run(() => setGoalProgressAction(goalId, value), { onError: setError, onSuccess: () => { setDraft(null); setError(""); } });
  }
  return (
    <div data-live-refresh-managed data-live-refresh-dirty={draft !== null}>
      <label htmlFor="goal-progress" className="label">Fortschritt</label>
      <div className="relative">
        <input id="goal-progress" className="input pr-9 tabular-nums" inputMode="numeric" maxLength={5} disabled={done || pending} value={done ? "100" : draft ?? String(progress)} aria-invalid={!!error} aria-describedby="goal-progress-hint"
          onFocus={(event) => event.target.select()} onChange={(event) => { setDraft(event.target.value); setError(""); }} onBlur={save}
          onKeyDown={(event) => { if (event.key === "Enter") save(); if (event.key === "Escape") { setDraft(null); setError(""); } }} />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted">%</span>
      </div>
      <p id="goal-progress-hint" className={clsx("mt-1.5 text-small", error ? "text-danger-700" : "text-muted")} role={error ? "alert" : undefined}>{error || (done ? "Erreichte Ziele zählen als 100 %." : progress === 100 ? "Geschafft? Dann setze den Status auf „Erreicht“." : "Eure Einschätzung, unabhängig von den Unterpunkten.")}</p>
    </div>
  );
}

/** Jede Angabe wird sofort beim Auswählen gespeichert. */
export function GoalFacts({ goalId, status, progress, sectionId, targetDate, assigneeIds, sections, members }: { goalId: number; status: GoalStatus; progress: number; sectionId: number | null; targetDate: string | null; assigneeIds: number[]; sections: SectionView[]; members: RoadmapPerson[] }) {
  const { pending, run } = useRoadmapAction();
  const [people, setPeople] = useState(assigneeIds);
  const key = assigneeIds.join();
  useEffect(() => { setPeople(key ? key.split(",").map(Number) : []); }, [key]);
  function toggle(value: string) {
    const id = Number(value), next = people.includes(id) ? people.filter((entry) => entry !== id) : [...people, id];
    setPeople(next);
    run(() => setGoalAssigneesAction(goalId, next), { rollback: () => setPeople(assigneeIds) });
  }
  return (
    <div className="space-y-4" data-live-refresh-block={pending}>
      <div><span className="label">Status</span><Select portal ariaLabel="Status" value={status} disabled={pending} options={GOAL_STATUS_OPTIONS} onChange={(value) => run(() => setGoalStatusAction(goalId, value))} /></div>
      {status !== "dropped" && <PercentField goalId={goalId} status={status} progress={progress} />}
      <div><span className="label">Abschnitt</span><Select portal ariaLabel="Abschnitt" placeholder="Ohne Abschnitt" value={sectionId == null ? "" : String(sectionId)} disabled={pending} options={sectionOptions(sections)} onChange={(value) => run(() => moveGoalAction(goalId, value ? Number(value) : null))} /></div>
      <div><span className="label">Genauer Termin</span><DatePicker portal ariaLabel="Genauer Termin" placeholder="Kein genauer Termin" value={targetDate ?? ""} disabled={pending} onChange={(value) => run(() => setGoalDateAction(goalId, value))} /></div>
      <div><span className="label">Verantwortlich</span><MultiSelect ariaLabel="Verantwortlich" placeholder="Niemand" searchable options={personOptions(members)} values={people.map(String)} onToggle={toggle} /></div>
    </div>
  );
}

function StepRow({ goalId, step, canEdit }: { goalId: number; step: StepView; canEdit: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: step.id, disabled: !canEdit });
  const [done, setDone] = useState(step.done), [title, setTitle] = useState<string | null>(null);
  const { pending, run } = useRoadmapAction();
  useEffect(() => setDone(step.done), [step.done]);
  const small = "inline-flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-disabled hover:bg-neutral-100 hover:text-secondary focus-visible:shadow-focus focus-visible:outline-none";
  function rename(event?: FormEvent) {
    event?.preventDefault();
    if (title === null || pending) return;
    if (!title.trim() || title.trim() === step.title) { setTitle(null); return; }
    run(() => updateStepAction(goalId, step.id, { title }), { onSuccess: () => setTitle(null) });
  }
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} data-live-refresh-block={isDragging || pending} className={clsx("flex items-start gap-1.5 bg-surface py-1", isDragging && "relative z-10 rounded-lg shadow-md ring-2 ring-brand-400")}>
      {canEdit && <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Verschieben: ${step.title}`} title="Ziehen zum Sortieren" className={clsx(small, "cursor-grab touch-none active:cursor-grabbing")}><Icon icon={GripVertical} /></button>}
      <input type="checkbox" checked={done} disabled={!canEdit || pending} aria-label={`Erledigt: ${step.title}`} className="mt-2 h-4 w-4 shrink-0 accent-brand-600" onChange={(event) => { const next = event.target.checked; setDone(next); run(() => updateStepAction(goalId, step.id, { done: next }), { rollback: () => setDone(step.done) }); }} />
      {title !== null
        ? <form onSubmit={rename} className="min-w-0 flex-1" data-live-refresh-managed data-live-refresh-dirty="true"><input autoFocus className="input" maxLength={300} aria-label="Unterpunkt umbenennen" value={title} onChange={(event) => setTitle(event.target.value)} onBlur={() => rename()} onKeyDown={(event) => { if (event.key === "Escape") setTitle(null); }} /></form>
        : <span className={clsx("min-w-0 flex-1 break-words px-1 pt-1.5 text-sm", done ? "text-muted line-through" : "text-primary")}>{step.title}</span>}
      {canEdit && title === null && <><button type="button" className={small} aria-label={`Umbenennen: ${step.title}`} title="Umbenennen" onClick={() => setTitle(step.title)}><Icon icon={Pencil} size={14} /></button><button type="button" disabled={pending} className={small} aria-label={`Entfernen: ${step.title}`} title="Entfernen" onClick={() => run(() => removeStepAction(goalId, step.id))}><Icon icon={X} /></button></>}
    </li>
  );
}

export function GoalSteps({ goalId, steps: initial, canEdit }: { goalId: number; steps: StepView[]; canEdit: boolean }) {
  const [steps, setSteps] = useState(initial), [title, setTitle] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const { pending, run } = useRoadmapAction();
  useEffect(() => setSteps(initial), [initial]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const next = arrayMove(steps, steps.findIndex((step) => step.id === active.id), steps.findIndex((step) => step.id === over.id));
    setSteps(next);
    run(() => reorderStepsAction(goalId, next.map((step) => step.id)), { rollback: () => setSteps(initial) });
  }
  function add(event: FormEvent) {
    event.preventDefault();
    if (pending || !title.trim()) return;
    run(() => addStepAction(goalId, title), { onSuccess: () => { setTitle(""); field.current?.focus(); } });
  }
  return (
    <div className="space-y-2">
      {!steps.length && !canEdit && <p className="text-sm text-muted">Keine Unterpunkte.</p>}
      <DndContext id={`dnd-steps-${goalId}`} sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ screenReaderInstructions: { draggable: "Drücke die Leertaste zum Aufnehmen, die Pfeiltasten zum Verschieben und erneut die Leertaste zum Ablegen." } }}>
        <SortableContext items={steps.map((step) => step.id)} strategy={verticalListSortingStrategy}><ul>{steps.map((step) => <StepRow key={step.id} goalId={goalId} step={step} canEdit={canEdit} />)}</ul></SortableContext>
      </DndContext>
      {canEdit && <form onSubmit={add} className="flex gap-2" data-live-refresh-managed data-live-refresh-dirty={title.trim() !== ""}><input ref={field} className="input min-w-0 flex-1" maxLength={300} aria-label="Neuer Unterpunkt" placeholder="Unterpunkt eingeben und Enter drücken" value={title} onChange={(event) => setTitle(event.target.value)} /><button type="submit" className="btn-secondary" disabled={pending || !title.trim()}>Hinzufügen</button></form>}
    </div>
  );
}

export function GoalComments({ goalId, comments, canEdit, canModerate }: { goalId: number; comments: CommentView[]; canEdit: boolean; canModerate: boolean }) {
  const [body, setBody] = useState("");
  const { pending, run } = useRoadmapAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!pending && body.trim()) run(() => addCommentAction(goalId, body), { onSuccess: () => setBody("") });
  }
  return (
    <div className="space-y-4">
      {canEdit && <form onSubmit={submit} className="space-y-2" data-live-refresh-managed data-live-refresh-dirty={body.trim() !== ""}><textarea className="input" rows={3} maxLength={5000} aria-label="Kommentar" placeholder="Kommentar schreiben …" value={body} onChange={(event) => setBody(event.target.value)} /><button type="submit" className="btn-primary" disabled={pending || !body.trim()}>Kommentieren</button></form>}
      {!comments.length && <p className="text-sm text-muted">Noch keine Kommentare.</p>}
      {comments.map((comment) => (
        <div key={comment.id} className="flex gap-3 border-t border-subtle pt-3">
          <Avatar username={comment.person} src={comment.avatarUrl} size={32} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 text-sm"><span className="font-semibold text-primary">{comment.person}</span><span className="text-xs text-muted">{comment.createdAt}</span>
              {canEdit && (comment.mine || canModerate) && <div className="ml-auto"><DeleteConfirm action={() => deleteCommentAction(goalId, comment.id)} requireWord={false} compact buttonLabel="Löschen" buttonClassName="btn-secondary btn-sm" title="Kommentar löschen" message="Der Kommentar wird dauerhaft entfernt." /></div>}
            </div>
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-secondary">{comment.body}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
