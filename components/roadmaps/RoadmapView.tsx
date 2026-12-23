// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useEffect, useState } from "react";
import { FolderPlus, Milestone, Plus } from "lucide-react";
import { Select } from "@/components/Select";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { segmentClass, segmentedGroupClass } from "@/components/ui/Segmented";
import { isOverdue, type ActivityView, type GoalView, type RoadmapPerson, type SectionView } from "@/lib/roadmaps/model";
import { ActivityList } from "./ActivityList";
import { GoalDialog, SectionDialog } from "./dialogs";
import { GoalList } from "./GoalList";
import { Timeline } from "./Timeline";

const VIEWS = [{ key: "list", label: "Liste" }, { key: "timeline", label: "Zeitstrahl" }, { key: "history", label: "Verlauf" }] as const;
type View = (typeof VIEWS)[number]["key"];
const FILTERS = [{ value: "all", label: "Alle Ziele" }, { value: "open", label: "Offene Ziele" }, { value: "mine", label: "Meine Ziele" }, { value: "overdue", label: "Überfällige Ziele" }];

export function RoadmapView({ roadmap, userId, sections, goals, members, activity, canEdit, today }: { roadmap: { id: number; startsOn: string | null; endsOn: string | null }; userId: number; sections: SectionView[]; goals: GoalView[]; members: RoadmapPerson[]; activity: ActivityView[]; canEdit: boolean; today: string }) {
  const storageKey = `orlina:roadmap-view:${userId}:${roadmap.id}`;
  const [view, setView] = useState<View>("list"), [filter, setFilter] = useState("all"), [dialog, setDialog] = useState<"goal" | "section" | null>(null);
  // Gespeichert werden nur Liste und Zeitstrahl; der Verlauf ist ein kurzer Blick.
  useEffect(() => { try { if (localStorage.getItem(storageKey) === "timeline") setView("timeline"); } catch { /* Speicher gesperrt */ } }, [storageKey]);
  function choose(next: View) {
    setView(next);
    if (next !== "history") try { localStorage.setItem(storageKey, next); } catch { /* Speicher gesperrt */ }
  }
  const matches = (goal: GoalView) => filter === "open" ? goal.status === "planned" || goal.status === "active"
    : filter === "mine" ? goal.assignees.some((person) => person.id === userId)
    : filter === "overdue" ? isOverdue(goal, sections.find((section) => section.id === goal.sectionId), today) : true;
  const shown = goals.filter(matches), empty = !goals.length && !sections.length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className={segmentedGroupClass} role="group" aria-label="Ansicht">
          {VIEWS.map((entry) => <button key={entry.key} type="button" aria-pressed={view === entry.key} onClick={() => choose(entry.key)} className={segmentClass(view === entry.key)}>{entry.label}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:grow">
          {view !== "history" && goals.length > 0 && <div className="w-48"><Select ariaLabel="Ziele filtern" value={filter} onChange={setFilter} options={FILTERS} /></div>}
          {canEdit && view === "list" && !empty && <button type="button" className="btn-secondary" onClick={() => setDialog("section")}><Icon icon={FolderPlus} />Abschnitt</button>}
          {canEdit && view !== "history" && !empty && <button type="button" className="btn-primary" onClick={() => setDialog("goal")}><Icon icon={Plus} />Neues Ziel</button>}
        </div>
      </div>
      {view === "history" ? <section className="card p-5" aria-label="Verlauf"><ActivityList entries={activity} roadmapId={roadmap.id} /></section>
        : empty ? <div className="card"><EmptyState icon={Milestone} title="Womit fängt es an?" description={canEdit ? "Lege Ziele an, die ihr erreichen wollt. Mit Abschnitten, etwa Semestern oder Phasen, wird daraus ein Fahrplan." : "In diesem Vorhaben gibt es noch keine Ziele."} action={canEdit && <><button type="button" className="btn-secondary" onClick={() => setDialog("section")}><Icon icon={FolderPlus} />Abschnitt anlegen</button><button type="button" className="btn-primary" onClick={() => setDialog("goal")}><Icon icon={Plus} />Erstes Ziel anlegen</button></>} /></div>
        : filter !== "all" && !shown.length ? <div className="card"><EmptyState icon={Milestone} title="Keine passenden Ziele" action={<button type="button" className="btn-secondary" onClick={() => setFilter("all")}>Alle Ziele anzeigen</button>} /></div>
        : view === "timeline" ? <Timeline roadmapId={roadmap.id} period={roadmap} sections={sections} goals={shown} today={today} />
        : <GoalList roadmapId={roadmap.id} sections={sections} goals={goals} visible={new Set(shown.map((goal) => goal.id))} filtered={filter !== "all"} today={today} canEdit={canEdit} />}
      {dialog === "goal" && <GoalDialog roadmapId={roadmap.id} sections={sections} members={members} onClose={() => setDialog(null)} />}
      {dialog === "section" && <SectionDialog roadmapId={roadmap.id} section={null} onClose={() => setDialog(null)} />}
    </div>
  );
}
