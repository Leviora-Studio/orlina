// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";
import { Select } from "@/components/Select";
import { FileInput } from "@/components/FileInput";
import type {PublicApplicationLocation} from "@/lib/public-application-submission";
import { submitAntragAction, type SubmitState } from "@/app/actions";

export function PublicAntragForm({
  locations,
  guard,
  financeModule=false,
}: {
  locations: PublicApplicationLocation[];
  financeModule?:boolean;
  guard: { ts: string; sig: string };
}) {
  const [state, action, pending] = useActionState(
    submitAntragAction,
    {} as SubmitState,
  );
  // Clientseitig fehlende Pflichtangaben (für eine klare „bitte ergänzen"-Meldung).
  const [missing, setMissing] = useState<string[]>([]);
  const [locationId,setLocationId]=useState("");
  const selected=locations.find(location=>String(location.id)===locationId);
  const enabledSlots=selected?.attachmentFields??(financeModule?[]:["finance_request","student_card","annex_a","annex_b"]);
  const requiredSlots=selected?.requiredAttachmentFields??(financeModule?[]:["finance_request","student_card"]);
  const aktuellerGuard = state.guard ?? guard;

  // Bewusst KEIN <form action={action}>: React 19 setzt das Formular nach einer
  // Action zurück und würde dabei v. a. die ausgewählten Dateien verwerfen. Über
  // onSubmit + manuellen Dispatch bleiben alle Eingaben & Dateien erhalten —
  // fehlende Angaben können ergänzt und dann abgesendet werden.
  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);

    const hasText = (key: string) => String(fd.get(key) ?? "").trim() !== "";
    const hasFile = (key: string) => {
      const v = fd.get(key);
      return v instanceof File && v.size > 0;
    };

    const need: string[] = [];
    if (!hasText("email")) need.push("E-Mail-Adresse");
    if (!hasText("locationId")) need.push("Standort");
    if (!hasText("title")) need.push("Antragsgegenstand");
    if (!hasText("applicant")) need.push("Antragsteller");
    if (requiredSlots.includes("finance_request")&&!hasFile("finance_request")) need.push("Finanzantrag (PDF)");
    if (requiredSlots.includes("student_card")&&!hasFile("student_card")) need.push("Studierendenausweis");

    setMissing(need);
    if (need.length > 0) return; // nichts absenden, nichts verwerfen

    startTransition(() => action(fd));
  }

  // „Danke"-Bestätigung (auch für still verworfene Bot-Einsendungen).
  if (state.ok) {
    return (
      <div className="py-6 text-center">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-success-50 text-success-600">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21.8 10A10 10 0 1 1 17 3.3"/><path d="m9 11 3 3L22 4"/></svg>
        </span>
        <p className="mt-3 text-lg font-semibold text-primary">
          Vielen Dank — dein Antrag wurde übermittelt.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      <p className="text-small text-muted">Pflichtfelder sind mit * gekennzeichnet.</p>
      {/* Zeitfalle (signiert). Nach einem abgelaufenen Token liefert die Action
          ein frisches mit — sonst scheiterte der zweite Versuch genauso. */}
      <input type="hidden" name="ts" value={aktuellerGuard.ts} />
      <input type="hidden" name="sig" value={aktuellerGuard.sig} />
      {/* Honeypot: für Menschen unsichtbar, Bots füllen es aus → still verworfen */}
      <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <div className="flex items-start gap-3 border-t border-subtle pt-6 first:border-t-0 first:pt-0">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">1</span>
        <div><h2 className="text-base font-semibold text-primary">Standort</h2><p className="mt-0.5 text-small text-muted">Wähle den Standort, an den sich dein Antrag richtet.</p></div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 sm:items-end sm:gap-4">
        <div>
          <label className="label">Standort *</label>
          <Select
            name="locationId"
            ariaLabel="Standort"
            value={locationId}
            onChange={value=>{setLocationId(value);setMissing([]);}}
            placeholder="Bitte wählen…"
            options={locations.map((l) => ({
              value: String(l.id),
              label: l.name,
            }))}
          />
        </div>
        {!financeModule&&<p className="text-sm text-slate-500">
          Anträge ab 500 Euro müssen an den Großen StuRa gestellt werden,
          Anträge unter 500 Euro an den entsprechenden Standort.
        </p>}
      </div>

      <div className="flex items-start gap-3 border-t border-subtle pt-6 first:border-t-0 first:pt-0">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">2</span>
        <div><h2 className="text-base font-semibold text-primary">Angaben zum Antrag</h2></div>
      </div>
      <div>
        <label htmlFor="ag" className="label">
          Antragsgegenstand *
        </label>
        <input
          id="ag"
          name="title"
          required
          className="input"
          placeholder="z. B. Grillabend am FB5"
        />
      </div>

      <div>
        <label htmlFor="contact-email" className="label">E-Mail-Adresse *</label>
        <input id="contact-email" name="email" type="email" required maxLength={254} autoComplete="email" className="input" />
        <p className="mt-1 text-xs text-slate-500">Die Adresse bleibt intern. Wenn für diesen Bereich aktiviert, erhältst du eine Empfangsbestätigung mit Status-Link und PDF.</p>
      </div>

      <div>
        <label htmlFor="as" className="label">
          Antragsteller *
        </label>
        <input
          id="as"
          name="applicant"
          required
          className="input"
          placeholder="z. B. Max Mustermann"
        />
      </div>

      <div className="flex items-start gap-3 border-t border-subtle pt-6 first:border-t-0 first:pt-0">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">3</span>
        <div><h2 className="text-base font-semibold text-primary">Unterlagen</h2><p className="mt-0.5 text-small text-muted">PDF-Dateien bis 25 MB; der Studierendenausweis auch als PNG oder JPG.</p></div>
      </div>
      {financeModule&&!selected&&<p className="rounded-lg bg-neutral-50 px-4 py-3 text-sm text-muted">Bitte zuerst einen Standort auswählen. Danach werden die benötigten Unterlagen angezeigt.</p>}
      {enabledSlots.includes("finance_request")&&<div>
        <label className="label">Finanzantrag (PDF) *</label>
        <FileInput name="finance_request" accept="application/pdf,.pdf" />
      </div>}

      {enabledSlots.includes("student_card")&&<div>
        <label className="label">Studierendenausweis (PDF, PNG, JPG) *</label>
        <FileInput
          name="student_card"
          accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
        />
      </div>}

      <div className="grid gap-4 sm:grid-cols-2">
        {enabledSlots.includes("annex_a")&&<div>
          <label className="label">Anlage A (PDF) <span className="font-normal text-muted">(optional)</span></label>
          <FileInput name="annex_a" accept="application/pdf,.pdf" />
        </div>}
        {enabledSlots.includes("annex_b")&&<div>
          <label className="label">Anlage B (PDF) <span className="font-normal text-muted">(optional)</span></label>
          <FileInput name="annex_b" accept="application/pdf,.pdf" />
        </div>}
      </div>

      {/* Clientseitige „bitte ergänzen"-Meldung — Eingaben bleiben erhalten. */}
      {missing.length > 0 && (
        <div
          className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800"
          role="alert"
        >
          <p className="font-medium">
            Bitte ergänze noch: {missing.join(", ")}.
          </p>
          <p className="mt-1">
            Deine bereits gemachten Eingaben und ausgewählten Dateien bleiben
            erhalten — du musst nichts erneut eingeben.
          </p>
        </div>
      )}

      {/* Serverseitiger Fehler (z. B. ungültiger Dateityp) — ebenfalls ohne Verlust. */}
      {missing.length === 0 && state.error && (
        <p className="rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-red-700" role="alert">
          {state.error}
        </p>
      )}

      <div className="border-t border-subtle pt-6">
        <button type="submit" disabled={pending} className="btn-primary h-12 w-full text-base">
          {pending ? "Wird übermittelt …" : "Antrag einreichen"}
        </button>
      </div>
    </form>
  );
}
