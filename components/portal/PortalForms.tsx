// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useState } from "react";
import { ArrowRight, CircleAlert, ShieldCheck } from "lucide-react";
import { FileInput } from "@/components/FileInput";
import { Icon } from "@/components/ui/Icon";
import { continueDraftAction, createDraftAction } from "@/app/antrag/actions";

type State = { error?: string; guard?: { ts: string; sig: string } };

/** Schritt 1: Studierendenausweis hochladen (legt den Entwurf an). */
export function StudentCardStartForm({ guard }: { guard: { ts: string; sig: string } }) {
  const [state, action, pending] = useActionState(createDraftAction, {} as State);
  const [hasFile, setHasFile] = useState(false);
  const current = state.guard ?? guard;
  return <form action={action} noValidate className="space-y-5">
    <input type="hidden" name="ts" value={current.ts} />
    <input type="hidden" name="sig" value={current.sig} />
    <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true"><label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div>
    <div className="rounded-xl border border-dashed border-strong bg-sunken/50 p-5">
      <label className="label">Studierendenausweis (PDF, PNG oder JPG) *</label>
      <p className="mb-3 text-xs text-muted">Akzeptierte Formate: PDF, PNG oder JPG (z. B. Foto oder Scan deines aktuellen Ausweises).</p>
      <FileInput
        name="student_card"
        accept="application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg"
        label="Studierendenausweis auswählen"
        onSelect={() => setHasFile(true)}
        required
      />
    </div>
    <p className="flex items-start gap-2 text-xs text-muted">
      <Icon icon={ShieldCheck} size={14} className="mt-0.5 shrink-0 text-success-600" />
      <span>Mit dem Upload wird dein Entwurf angelegt und für 30 Tage gespeichert. Der Ausweis ist nur für das zuständige Gremium sichtbar.</span>
    </p>
    {state.error && <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm text-danger-800"><Icon icon={CircleAlert} className="mt-0.5 shrink-0" />{state.error}</p>}
    <div className="flex justify-end border-t border-subtle pt-5">
      <button className="btn-primary" disabled={pending || !hasFile}>
        {pending ? "Wird hochgeladen …" : "Hochladen und weiter"}
        {!pending && <Icon icon={ArrowRight} size={16} />}
      </button>
    </div>
  </form>;
}

/** Entwurf über den Entwurfslink fortsetzen. */
export function ContinueDraftForm() {
  const [state, action, pending] = useActionState(continueDraftAction, {} as State);
  return <form action={action} noValidate className="space-y-5">
    <div>
      <label htmlFor="draft-link" className="label">Dein Entwurfslink *</label>
      <input id="draft-link" name="link" className="input font-mono text-sm" placeholder="https://…/antrag/entwurf/…" autoComplete="off" />
      <p className="mt-1.5 text-xs text-muted">Du kannst den vollständigen Link direkt aus dem PDF oder deiner Zwischenablage einfügen.</p>
    </div>
    {state.error && <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm text-danger-800"><Icon icon={CircleAlert} className="mt-0.5 shrink-0" />{state.error}</p>}
    <div className="flex justify-end border-t border-subtle pt-5">
      <button className="btn-primary" disabled={pending}>
        {pending ? "Wird geöffnet …" : "Entwurf öffnen"}
        {!pending && <Icon icon={ArrowRight} size={16} />}
      </button>
    </div>
  </form>;
}
