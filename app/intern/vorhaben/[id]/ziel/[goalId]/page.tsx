// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { ChevronDown } from "lucide-react";
import { notFound } from "next/navigation";
import { deleteGoalAction } from "@/app/intern/vorhaben/actions";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { ActivityList } from "@/components/roadmaps/ActivityList";
import { GoalComments, GoalFacts, GoalSteps, GoalTextButtons } from "@/components/roadmaps/GoalDetail";
import { GoalStatusPill, personName } from "@/components/roadmaps/parts";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";
import { formatDateTime, todayInBerlin } from "@/lib/dates";
import { allows } from "@/lib/roadmaps/access";
import { formatDay, formatPeriod, goalPercent, isOverdue } from "@/lib/roadmaps/model";
import { orNotFound } from "@/lib/roadmaps/page";
import { loadGoal } from "@/lib/roadmaps/query";

export const metadata = { title: "Ziel — Orlina" };

export default async function GoalPage({ params }: { params: Promise<{ id: string; goalId: string }> }) {
  const user = await requireUser(), { id, goalId } = await params;
  const data = await orNotFound(loadGoal(user, Number(goalId)));
  const { roadmap, level, goal, sections, steps, members, assigneeIds, comments, activity, creator } = data;
  if (roadmap.id !== Number(id)) notFound();
  const canEdit = allows(level, "write"), section = sections.find((entry) => entry.id === goal.sectionId) ?? null;
  const overdue = isOverdue(goal, section, todayInBerlin()), done = steps.filter((step) => step.done).length;
  const card = "card space-y-3 p-5", heading = "text-lg font-semibold text-primary";
  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Vorhaben", href: "/intern/vorhaben" }, { label: roadmap.name, href: `/intern/vorhaben/${roadmap.id}` }, { label: goal.title }]}
        title={goal.title}
        badges={<><GoalStatusPill status={goal.status} />{overdue && <Badge tone="danger">Überfällig</Badge>}</>}
        meta={<>{goal.doneOn && <span>Erreicht am {formatDay(goal.doneOn)}</span>}<span>Angelegt {creator && `von ${creator} `}am {formatDateTime(goal.createdAt, "medium")}</span></>}
        actions={canEdit && <GoalTextButtons goal={{ id: goal.id, title: goal.title, description: goal.description ?? "", result: goal.result ?? "", revision: goal.revision }} />}
      />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <aside className="card p-5 lg:order-2" aria-label="Angaben">
          {canEdit ? <GoalFacts goalId={goal.id} status={goal.status} progress={goal.progress} sectionId={goal.sectionId} targetDate={goal.targetDate} assigneeIds={assigneeIds} sections={sections} members={members} />
            : <dl className="space-y-3 text-sm">{[...(goal.status === "dropped" ? [] : [["Fortschritt", `${goalPercent(goal)} %`]]), ["Abschnitt", section?.name ?? "Ohne Abschnitt"], ["Genauer Termin", goal.targetDate ? formatDay(goal.targetDate) : "Kein genauer Termin"], ["Verantwortlich", members.filter((person) => assigneeIds.includes(person.id)).map(personName).join(", ") || "Niemand"]].map(([label, value]) => <div key={label}><dt className="text-small text-muted">{label}</dt><dd className="break-words text-primary">{value}</dd></div>)}</dl>}
          {section && !goal.targetDate && formatPeriod(section.startsOn, section.endsOn) && <p className="mt-3 text-small text-muted">Zeitraum des Abschnitts: {formatPeriod(section.startsOn, section.endsOn)}</p>}
        </aside>
        <div className="min-w-0 space-y-5 lg:order-1">
          {goal.result && <section className={card}><h2 className={heading}>Ergebnis</h2><p className="whitespace-pre-wrap break-words text-sm text-secondary">{goal.result}</p></section>}
          <section className={card}><h2 className={heading}>Beschreibung</h2>{goal.description ? <p className="whitespace-pre-wrap break-words text-sm text-secondary">{goal.description}</p> : <p className="text-sm text-muted">Keine Beschreibung.</p>}</section>
          <section className={card}><h2 className={heading}>Unterpunkte{steps.length > 0 && <span className="ml-2 text-sm font-normal tabular-nums text-muted">{done} von {steps.length} erledigt</span>}</h2><GoalSteps goalId={goal.id} steps={steps} canEdit={canEdit} /></section>
          <section className={card}><h2 className={heading}>Kommentare</h2><GoalComments goalId={goal.id} comments={comments} canEdit={canEdit} canModerate={level === "manage"} /></section>
          <details className="collapsible card p-5"><summary className="flex cursor-pointer items-center justify-between gap-3 text-lg font-semibold text-primary">Verlauf<Icon icon={ChevronDown} className="chev text-muted transition-transform duration-base" /></summary><div className="mt-3"><ActivityList entries={activity} /></div></details>
          {canEdit && <section className="card border-danger-200 p-5"><h2 className={heading}>Ziel löschen</h2><p className="mb-3 mt-1 text-sm text-muted">Wird das Ziel nur nicht mehr verfolgt, setze den Status auf „Verworfen“. So bleibt es nachvollziehbar.</p><DeleteConfirm action={deleteGoalAction.bind(null, roadmap.id, goal.id)} buttonLabel="Ziel löschen" title={`Ziel „${goal.title}“ löschen`} message="Das Ziel wird mit Unterpunkten und Kommentaren in den Papierkorb verschoben." /></section>}
        </div>
      </div>
    </div>
  );
}
