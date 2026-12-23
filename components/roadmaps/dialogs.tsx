// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState, type FormEvent } from "react";
import { createGoalAction, createSectionAction, deleteSectionAction, updateSectionAction } from "@/app/intern/vorhaben/actions";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { MultiSelect } from "@/components/MultiSelect";
import { Select } from "@/components/Select";
import { ConfirmError, ConfirmFooter } from "@/components/ui/ConfirmParts";
import { toast } from "@/components/ui/Toaster";
import type { RoadmapPerson, SectionView } from "@/lib/roadmaps/model";
import { useRoadmapAction } from "./use-roadmap-action";

export const personOptions = (members: RoadmapPerson[]) => members.map((person) => ({ value: String(person.id), label: person.name ? `${person.name} (${person.username})` : person.username }));
export const sectionOptions = (sections: SectionView[]) => [{ value: "", label: "Ohne Abschnitt" }, ...sections.map((section) => ({ value: String(section.id), label: section.name }))];

export function GoalDialog({ roadmapId, sections, members, onClose }: { roadmapId: number; sections: SectionView[]; members: RoadmapPerson[]; onClose: () => void }) {
  const [title, setTitle] = useState(""), [description, setDescription] = useState(""), [section, setSection] = useState(""), [date, setDate] = useState(""), [people, setPeople] = useState<string[]>([]), [error, setError] = useState("");
  const { pending, run } = useRoadmapAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    run(() => createGoalAction(roadmapId, { title, description, sectionId: section ? Number(section) : null, targetDate: date, assigneeIds: people.map(Number) }), { onError: setError, onSuccess: () => { toast("Ziel angelegt."); onClose(); } });
  }
  return (
    <Modal portal manageFocus open onClose={onClose} title="Neues Ziel">
      <form onSubmit={submit} noValidate>
        <div className="space-y-4">
          <div><label htmlFor="goal-title" className="label">Was soll erreicht werden?</label><input id="goal-title" className="input" autoFocus maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="z. B. Neue Website veröffentlichen" /></div>
          <div><label htmlFor="goal-description" className="label">Beschreibung (optional)</label><textarea id="goal-description" className="input" rows={4} maxLength={10000} value={description} onChange={(event) => setDescription(event.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><span className="label">Abschnitt</span><Select portal ariaLabel="Abschnitt" value={section} onChange={setSection} options={sectionOptions(sections)} placeholder="Ohne Abschnitt" /></div>
            <div><span className="label">Genauer Termin (optional)</span><DatePicker portal ariaLabel="Genauer Termin" value={date} onChange={setDate} /></div>
          </div>
          <div><span className="label">Verantwortlich (optional)</span><MultiSelect ariaLabel="Verantwortlich" placeholder="Niemand" searchable options={personOptions(members)} values={people} onToggle={(value) => setPeople((current) => current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value])} /></div>
          {error && <ConfirmError>{error}</ConfirmError>}
        </div>
        <ConfirmFooter><button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button><button type="submit" disabled={pending} className="btn-primary">Ziel anlegen</button></ConfirmFooter>
      </form>
    </Modal>
  );
}

export function SectionDialog({ roadmapId, section, goalCount = 0, onClose }: { roadmapId: number; section: SectionView | null; goalCount?: number; onClose: () => void }) {
  const [name, setName] = useState(section?.name ?? ""), [startsOn, setStart] = useState(section?.startsOn ?? ""), [endsOn, setEnd] = useState(section?.endsOn ?? ""), [error, setError] = useState(""), [removing, setRemoving] = useState(false);
  const { pending, run } = useRoadmapAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    const input = { name, startsOn, endsOn };
    run(() => section ? updateSectionAction(roadmapId, section.id, input) : createSectionAction(roadmapId, input), { onError: setError, onSuccess: onClose });
  }
  if (section && removing) return (
    <Modal portal manageFocus open onClose={onClose} title="Abschnitt löschen">
      <p className="text-sm text-secondary">Der Abschnitt „{section.name}“ wird entfernt. {goalCount ? `${goalCount === 1 ? "Sein Ziel bleibt" : `Seine ${goalCount} Ziele bleiben`} erhalten und ${goalCount === 1 ? "steht" : "stehen"} danach unter „Ohne Abschnitt“.` : "Er enthält keine Ziele."}</p>
      {error && <ConfirmError>{error}</ConfirmError>}
      <ConfirmFooter><button type="button" className="btn-secondary" onClick={() => setRemoving(false)}>Zurück</button><button type="button" className="btn-danger" disabled={pending} onClick={() => run(() => deleteSectionAction(roadmapId, section.id), { onError: setError, onSuccess: onClose })}>Abschnitt löschen</button></ConfirmFooter>
    </Modal>
  );
  return (
    <Modal portal manageFocus open onClose={onClose} title={section ? "Abschnitt bearbeiten" : "Neuer Abschnitt"}>
      <form onSubmit={submit} noValidate>
        <div className="space-y-4">
          <div><label htmlFor="section-name" className="label">Name</label><input id="section-name" className="input" autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="z. B. Wintersemester 2026/27 oder Vorbereitung" /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><span className="label">Beginn (optional)</span><DatePicker portal ariaLabel="Beginn" value={startsOn} onChange={setStart} maxDate={endsOn || undefined} /></div>
            <div><span className="label">Ende (optional)</span><DatePicker portal ariaLabel="Ende" value={endsOn} onChange={setEnd} minDate={startsOn || undefined} /></div>
          </div>
          <p className="text-small text-muted">Ziele ohne eigenen Termin gelten nach dem Ende ihres Abschnitts als überfällig.</p>
          {error && <ConfirmError>{error}</ConfirmError>}
        </div>
        <ConfirmFooter>
          {section && <button type="button" className="btn-ghost text-danger-700 sm:mr-auto" onClick={() => { setError(""); setRemoving(true); }}>Abschnitt löschen</button>}
          <button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button><button type="submit" disabled={pending} className="btn-primary">{section ? "Speichern" : "Abschnitt anlegen"}</button>
        </ConfirmFooter>
      </form>
    </Modal>
  );
}
