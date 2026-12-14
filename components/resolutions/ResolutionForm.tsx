// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { startTransition, useActionState, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";

type State = { error?: string; success?: string };

export type MeetingChoice = { id: number; label: string; date: string | null };

export type ResolutionFormValues = {
  title: string; body: string; decidedOn: string; meetingId: number | null; meetingLabel: string;
  votesYes: string; votesNo: string; votesAbstain: string; effectiveFrom: string; isPublic: boolean; internalNote: string;
};

export const EMPTY_RESOLUTION: ResolutionFormValues = {
  title: "", body: "", decidedOn: "", meetingId: null, meetingLabel: "", votesYes: "", votesNo: "", votesAbstain: "",
  effectiveFrom: "", isPublic: true, internalNote: "",
};

/**
 * Anlegen und Bearbeiten eines Beschlusses mit ausdrücklichem Speichern. Die Sitzung
 * kommt aus der Auswahl lesbarer Sitzungen oder als eigene Angabe. Eingaben bleiben
 * nach Fehlern stehen (kein React-Formular-Reset).
 */
export function ResolutionForm({ action, initial, meetings, submit, cancelHref, numberPreview }: {
  action: (state: State, data: FormData) => Promise<State>;
  initial: ResolutionFormValues;
  meetings: MeetingChoice[];
  submit: string;
  cancelHref?: string;
  numberPreview?: string;
}) {
  const [state, dispatch, pending] = useActionState(action, {});
  const known = initial.meetingId != null && meetings.some((meeting) => meeting.id === initial.meetingId);
  const [meeting, setMeeting] = useState(initial.meetingId != null ? String(initial.meetingId) : initial.meetingLabel ? "custom" : "");
  const [decidedOn, setDecidedOn] = useState(initial.decidedOn);
  const [effectiveFrom, setEffectiveFrom] = useState(initial.effectiveFrom);
  const options = [
    { value: "", label: "Keine Angabe" },
    ...meetings.map((entry) => ({ value: String(entry.id), label: entry.label })),
    // Verknüpfte Sitzung ohne eigenen Lesezugriff bleibt erhalten, solange sie nicht geändert wird.
    ...(initial.meetingId != null && !known ? [{ value: String(initial.meetingId), label: `${initial.meetingLabel || "Verknüpfte Sitzung"} (kein Zugriff)` }] : []),
    { value: "custom", label: "Eigene Angabe …" },
  ];
  function chooseMeeting(value: string) {
    setMeeting(value);
    const date = meetings.find((entry) => String(entry.id) === value)?.date;
    if (date && !decidedOn) setDecidedOn(date);
  }
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }
  return (
    <form onSubmit={onSubmit} noValidate>
      <fieldset disabled={pending} className="min-w-0 divide-y divide-subtle">
        <div className="space-y-4 pb-6">
          {numberPreview && <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-secondary ring-1 ring-inset ring-neutral-200/80">Beschlussnummer beim Speichern: <span className="font-semibold tabular-nums text-brand-700">{numberPreview}</span> (wird automatisch vergeben)</p>}
          <label className="block text-sm"><span className="label">Titel</span>
            <input name="title" defaultValue={initial.title} maxLength={300} required className="input" placeholder="z. B. Anschaffung einer Musikanlage" />
          </label>
          <label className="block text-sm"><span className="label">Beschlusstext</span>
            <textarea name="body" defaultValue={initial.body} maxLength={50000} required rows={8} className="input min-h-40 leading-relaxed" placeholder="Der Studierendenrat beschließt …" />
          </label>
        </div>

        <FormSection title="Sitzung und Gültigkeit">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <span className="label">Sitzung</span>
              <Select searchable portal ariaLabel="Sitzung" name="meeting" value={meeting} onChange={chooseMeeting} options={options} searchPlaceholder="Sitzung suchen …" />
              {meeting === "custom" && <input name="meetingLabel" defaultValue={initial.meetingId == null ? initial.meetingLabel : ""} maxLength={300} className="input mt-2" placeholder="z. B. 5. ordentliche Sitzung, 12.05.2026" aria-label="Sitzung (eigene Angabe)" />}
              <p className="mt-1 text-xs text-muted">Wähle eine Sitzung, auf die du Zugriff hast, oder trage sie selbst ein. Öffentlich erscheint nur die Bezeichnung.</p>
            </div>
            <div>
              <span className="label">Beschlussdatum</span>
              <DatePicker name="decidedOn" value={decidedOn} onChange={setDecidedOn} portal ariaLabel="Beschlussdatum" />
            </div>
            <div>
              <span className="label">In Kraft ab</span>
              <DatePicker name="effectiveFrom" value={effectiveFrom} onChange={setEffectiveFrom} portal ariaLabel="In Kraft ab" />
              <p className="mt-1 text-xs text-muted">Leer lassen, wenn der Beschluss mit der Beschlussfassung gilt.</p>
            </div>
          </div>
        </FormSection>

        <fieldset className="min-w-0 py-6">
          <legend className="float-left mb-3 w-full text-sm font-semibold text-primary">Abstimmungsergebnis <span className="font-normal text-muted">(optional)</span></legend>
          <div className="clear-left grid grid-cols-3 gap-3 sm:max-w-md">
            {([["votesYes", "Dafür", initial.votesYes], ["votesNo", "Dagegen", initial.votesNo], ["votesAbstain", "Enthaltungen", initial.votesAbstain]] as const).map(([name, label, value]) => (
              <label key={name} className="block min-w-0 text-sm"><span className="label truncate">{label}</span>
                <input name={name} defaultValue={value} inputMode="numeric" pattern="[0-9]*" maxLength={6} className="input tabular-nums" />
              </label>
            ))}
          </div>
        </fieldset>

        <FormSection title="Sichtbarkeit">
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="isPublic" defaultChecked={initial.isPublic} className="switch mt-0.5" />
            <span><span className="font-medium text-primary">Im öffentlichen Beschlussregister zeigen</span><span className="block text-small text-muted">Ohne Haken bleibt der Beschluss intern (z. B. Personalangelegenheiten); nur Berechtigte dieses Unterregisters sehen ihn.</span></span>
          </label>
          <label className="block text-sm"><span className="label">Interne Notiz (nie öffentlich)</span>
            <textarea name="internalNote" defaultValue={initial.internalNote} maxLength={10000} rows={3} className="input" />
          </label>
        </FormSection>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-5">
        <button className="btn-primary" disabled={pending}>{pending ? "Wird gespeichert …" : submit}</button>
        {cancelHref && <Link href={cancelHref} className="btn-secondary">Abbrechen</Link>}
        {state.error && <p role="alert" className="text-sm text-danger-700">{state.error}</p>}
        {state.success && <p role="status" className="text-sm text-success-700">{state.success}</p>}
      </div>
    </form>
  );
}

function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 py-6">
      <h3 className="text-sm font-semibold text-primary">{title}</h3>
      {children}
    </section>
  );
}
