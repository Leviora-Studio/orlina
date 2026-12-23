// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState, type FormEvent } from "react";
import { createRoadmapAction, duplicateRoadmapAction, updateRoadmapAction } from "@/app/intern/vorhaben/actions";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { Select } from "@/components/Select";
import { ConfirmError, ConfirmFooter } from "@/components/ui/ConfirmParts";
import { toast } from "@/components/ui/Toaster";
import { addDays, SECTION_PRESET_OPTIONS, suggestSections, type SectionPreset } from "@/lib/roadmaps/model";
import { useRoadmapAction } from "./use-roadmap-action";

function PeriodFields({ startsOn, endsOn, onStart, onEnd, portal = false }: { startsOn: string; endsOn: string; onStart: (value: string) => void; onEnd: (value: string) => void; portal?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div><span className="label">Beginn (optional)</span><DatePicker portal={portal} ariaLabel="Beginn" value={startsOn} onChange={onStart} maxDate={endsOn || undefined} /></div>
      <div><span className="label">Ende (optional)</span><DatePicker portal={portal} ariaLabel="Ende" value={endsOn} onChange={onEnd} minDate={startsOn || undefined} /></div>
    </div>
  );
}

export function CreateRoadmapForm() {
  const [name, setName] = useState(""), [description, setDescription] = useState(""), [startsOn, setStart] = useState(""), [endsOn, setEnd] = useState("");
  const [preset, setPreset] = useState<SectionPreset>("none"), [error, setError] = useState("");
  const { pending, run } = useRoadmapAction();
  const drafts = suggestSections(preset, startsOn || null, endsOn || null);
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    run(() => createRoadmapAction({ name, description, startsOn, endsOn, preset }), { onError: setError });
  }
  return (
    <form onSubmit={submit} noValidate className="card max-w-2xl space-y-5 p-6">
      <div>
        <label htmlFor="roadmap-name" className="label">Name</label>
        <input id="roadmap-name" className="input" autoFocus maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="z. B. Legislatur 2026/27" />
      </div>
      <div>
        <label htmlFor="roadmap-description" className="label">Beschreibung (optional)</label>
        <textarea id="roadmap-description" className="input" rows={3} maxLength={2000} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Worum geht es, was soll am Ende erreicht sein?" />
      </div>
      <PeriodFields startsOn={startsOn} endsOn={endsOn} onStart={setStart} onEnd={setEnd} />
      <div>
        <span className="label">Abschnitte vorschlagen</span>
        <Select ariaLabel="Abschnitte vorschlagen" value={preset} onChange={(value) => setPreset(value as SectionPreset)} options={SECTION_PRESET_OPTIONS} />
        <p className="mt-1.5 text-small text-muted">
          {preset === "none"
            ? "Abschnitte gliedern dein Vorhaben, zum Beispiel nach Semestern oder Phasen. Du kannst sie jederzeit anlegen und ändern."
            : drafts.length ? `Es entstehen: ${drafts.map((draft) => draft.name).join(", ")}. Danach frei änderbar.` : "Bitte Beginn und Ende angeben, damit Abschnitte vorgeschlagen werden können."}
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
      <button type="submit" disabled={pending} className="btn-primary">Vorhaben erstellen</button>
      <p className="text-small text-muted">Zunächst siehst nur du das Vorhaben (und Admins). In den Einstellungen kannst du es für Personen und Gruppen freigeben.</p>
    </form>
  );
}

export function RoadmapGeneralForm({ id, initial }: { id: number; initial: { name: string; description: string; startsOn: string; endsOn: string } }) {
  const [values, setValues] = useState(initial), [saved, setSaved] = useState(initial), [error, setError] = useState("");
  const { pending, run } = useRoadmapAction();
  const dirty = JSON.stringify(values) !== JSON.stringify(saved);
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    run(() => updateRoadmapAction(id, values), { onError: setError, onSuccess: () => { setSaved(values); toast("Gespeichert."); } });
  }
  return (
    <form onSubmit={submit} noValidate className="space-y-4" data-live-refresh-managed data-live-refresh-dirty={dirty}>
      <div><label htmlFor="settings-name" className="label">Name</label><input id="settings-name" className="input" maxLength={120} value={values.name} onChange={(event) => setValues({ ...values, name: event.target.value })} /></div>
      <div><label htmlFor="settings-description" className="label">Beschreibung</label><textarea id="settings-description" className="input" rows={3} maxLength={2000} value={values.description} onChange={(event) => setValues({ ...values, description: event.target.value })} /></div>
      <PeriodFields startsOn={values.startsOn} endsOn={values.endsOn} onStart={(startsOn) => setValues({ ...values, startsOn })} onEnd={(endsOn) => setValues({ ...values, endsOn })} />
      <p className="text-small text-muted">Der Zeitraum gibt den Rahmen für den Zeitstrahl vor. Abschnitte und Termine verändert er nicht.</p>
      {error && <p role="alert" className="text-sm text-danger-700">{error}</p>}
      <button type="submit" disabled={pending || !dirty} className="btn-primary">Speichern</button>
    </form>
  );
}

export function DuplicateRoadmapDialog({ roadmap, open, onClose }: { roadmap: { id: number; name: string; startsOn: string | null; endsOn: string | null }; open: boolean; onClose: () => void }) {
  const [name, setName] = useState(`${roadmap.name.slice(0, 112)} (Kopie)`), [scope, setScope] = useState("all"), [error, setError] = useState("");
  const [startsOn, setStart] = useState(roadmap.startsOn && roadmap.endsOn ? addDays(roadmap.endsOn, 1) : "");
  const { pending, run } = useRoadmapAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    run(() => duplicateRoadmapAction(roadmap.id, { name, startsOn, onlyOpen: scope === "open" }), { onError: setError });
  }
  return (
    <Modal portal manageFocus open={open} onClose={onClose} title="Vorhaben duplizieren">
      <form onSubmit={submit} noValidate>
        <div className="space-y-4">
          <p className="text-sm text-secondary">Abschnitte, Ziele und Unterpunkte werden in ein neues Vorhaben kopiert, das zunächst nur dir gehört. Alle Ziele beginnen wieder bei „Geplant“. Verantwortliche, Ergebnisse, Kommentare, Verlauf und Freigaben werden nicht übernommen.</p>
          <div><label htmlFor="copy-name" className="label">Name</label><input id="copy-name" className="input" maxLength={120} value={name} onChange={(event) => setName(event.target.value)} /></div>
          <div><span className="label">Welche Ziele?</span><Select portal ariaLabel="Welche Ziele?" value={scope} onChange={setScope} options={[{ value: "all", label: "Alle Ziele" }, { value: "open", label: "Nur noch nicht erreichte Ziele" }]} /></div>
          {roadmap.startsOn && <div>
            <span className="label">Neuer Beginn (optional)</span>
            <DatePicker portal ariaLabel="Neuer Beginn" value={startsOn} onChange={setStart} />
            <p className="mt-1.5 text-small text-muted">{startsOn ? "Alle Zeiträume und Termine verschieben sich entsprechend." : "Ohne neuen Beginn werden keine Zeiträume und Termine übernommen."} Namen von Abschnitten bleiben gleich.</p>
          </div>}
          {error && <ConfirmError>{error}</ConfirmError>}
        </div>
        <ConfirmFooter><button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button><button type="submit" disabled={pending} className="btn-primary">Duplizieren</button></ConfirmFooter>
      </form>
    </Modal>
  );
}
