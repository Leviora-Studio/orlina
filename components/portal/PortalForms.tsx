// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState } from "react";
import { FileInput } from "@/components/FileInput";
import { continueDraftAction, createDraftAction } from "@/app/antrag/actions";

type State = { error?: string; guard?: { ts: string; sig: string } };

/** Schritt 1: Studierendenausweis hochladen (legt den Entwurf an). */
export function StudentCardStartForm({ guard }: { guard: { ts: string; sig: string } }) {
  const [state, action, pending] = useActionState(createDraftAction, {} as State);
  const current = state.guard ?? guard;
  return <form action={action} noValidate className="space-y-4">
    <input type="hidden" name="ts" value={current.ts} />
    <input type="hidden" name="sig" value={current.sig} />
    <div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true"><label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div>
    <div><label className="label">Studierendenausweis (PDF, PNG oder JPG) *</label><FileInput name="student_card" accept="application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg" required /></div>
    <p className="text-small text-muted">Der Ausweis bleibt intern und wird nie öffentlich angezeigt. Mit dem Upload entsteht dein Entwurf mit einem persönlichen Entwurfslink.</p>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    <button className="btn-primary" disabled={pending}>{pending ? "Wird hochgeladen …" : "Hochladen und weiter"}</button>
  </form>;
}

/** Entwurf über den Entwurfslink fortsetzen. */
export function ContinueDraftForm() {
  const [state, action, pending] = useActionState(continueDraftAction, {} as State);
  return <form action={action} noValidate className="space-y-4">
    <div><label htmlFor="draft-link" className="label">Dein Entwurfslink *</label><input id="draft-link" name="link" className="input" placeholder="https://…/antrag/entwurf/…" autoComplete="off" /></div>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    <button className="btn-primary" disabled={pending}>{pending ? "Wird geöffnet …" : "Entwurf öffnen"}</button>
  </form>;
}
