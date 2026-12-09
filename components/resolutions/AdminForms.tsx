// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { startTransition, useActionState, type FormEvent, type ReactNode } from "react";
import { Select } from "@/components/Select";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import type { ResolutionNumbering } from "@/lib/resolutions/numbering";
import { NumberingFields } from "./NumberingFields";

type State = { error?: string; success?: string };
type Action = (state: State, formData: FormData) => Promise<State>;

function Feedback({ state }: { state: State }) {
  return <>
    {state.error && <p role="alert" className="text-sm text-danger-700">{state.error}</p>}
    {state.success && <p role="status" className="text-sm text-success-700">{state.success}</p>}
  </>;
}

/** Schickt das Formular ohne React-Reset ab: Eingaben bleiben nach Fehlern und Speichern stehen. */
function retainedSubmit(dispatch: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  };
}

function ActionForm({ action, submit, children, className = "space-y-4" }: { action: Action; submit: string; children: ReactNode; className?: string }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form onSubmit={retainedSubmit(formAction)} className={className} noValidate>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Wird gespeichert …" : submit}</button>
        <Feedback state={state} />
      </div>
    </form>
  );
}

const nameField = (value?: string) => (
  <label className="block text-sm"><span className="label">Name (erscheint öffentlich als Unterregister)</span>
    <input name="name" defaultValue={value} maxLength={120} required className="input" placeholder="z. B. Standort Köthen" autoComplete="off" />
  </label>
);
const descriptionField = (value?: string | null) => (
  <label className="block text-sm"><span className="label">Beschreibung (optional, intern)</span>
    <textarea name="description" defaultValue={value ?? ""} maxLength={1000} rows={2} className="input" />
  </label>
);

export function CreateRegisterForm({ action }: { action: Action }) {
  return (
    <ActionForm action={action} submit="Unterregister anlegen">
      {nameField()}
      {descriptionField()}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-primary">Beschlussnummer</legend>
        <NumberingFields />
      </fieldset>
    </ActionForm>
  );
}

export function RegisterGeneralForm({ action, name, description }: { action: Action; name: string; description: string | null }) {
  return <ActionForm action={action} submit="Speichern">{nameField(name)}{descriptionField(description)}</ActionForm>;
}

export function RegisterNumberingForm({ action, numbering }: { action: Action; numbering: ResolutionNumbering }) {
  return <ActionForm action={action} submit="Nummernformat speichern"><NumberingFields initial={numbering} /></ActionForm>;
}

export function AccessAddForm({ action, kind, options }: { action: Action; kind: "user" | "group"; options: { value: string; label: string }[] }) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form onSubmit={retainedSubmit(formAction)} className="space-y-2" noValidate>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-0 flex-1 basis-48">
          <span className="label">{kind === "user" ? "Person freigeben" : "Gruppe freigeben"}</span>
          <Select name={kind === "user" ? "userId" : "groupId"} placeholder={kind === "user" ? "Person …" : "Gruppe …"} searchable searchPlaceholder="Suchen …" options={options} />
        </div>
        <div className="w-full sm:w-56">
          <span className="label">Zugriff</span>
          <Select name="accessLevel" ariaLabel="Zugriff für neue Freigabe" defaultValue="read" options={ACCESS_LEVEL_OPTIONS} />
        </div>
        <button className="btn-primary" disabled={pending} aria-label={kind === "user" ? "Person freigeben" : "Gruppe freigeben"}>Freigeben</button>
      </div>
      <Feedback state={state} />
    </form>
  );
}
