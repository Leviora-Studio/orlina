// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState } from "react";
import { CheckCircle2, CircleAlert, CircleHelp } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { FileInput } from "@/components/FileInput";

type State = { error?: string; guard?: { ts: string; sig: string }; result?: { status: string; text: string; detail?: string; warning?: string; link?: string } };

/** Formular „Antrag prüfen“ (öffentlich mit Zeitfalle, intern ohne). */
export function VerifyForm({ action, guard }: { action: (previous: State, form: FormData) => Promise<State>; guard?: { ts: string; sig: string } }) {
  const [state, formAction, pending] = useActionState(action, {} as State);
  const current = state.guard ?? guard;
  const tone = state.result?.status === "valid" ? "border-green-200 bg-green-50 text-green-900" : state.result?.status === "modified" ? "border-red-200 bg-red-50 text-red-900" : "border-slate-200 bg-slate-50 text-slate-800";
  return <form action={formAction} noValidate className="space-y-4">
    {current && <><input type="hidden" name="ts" value={current.ts} /><input type="hidden" name="sig" value={current.sig} /><div className="absolute left-[-9999px] top-[-9999px]" aria-hidden="true"><label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" /></label></div></>}
    <FileInput name="file" accept="application/pdf,.pdf" required />
    <p className="text-xs text-muted">Die Datei wird nur für die Prüfung verarbeitet und nicht gespeichert (höchstens 25 MB).</p>
    <button className="btn-primary" disabled={pending}>{pending ? "Wird geprüft …" : "Prüfen"}</button>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    {state.result && <div role="status" className={`flex gap-3 rounded-lg border p-4 text-sm ${tone}`}><Icon icon={state.result.status === "valid" ? CheckCircle2 : state.result.status === "modified" ? CircleAlert : CircleHelp} className="mt-0.5 shrink-0" /><div><p className="font-semibold">{state.result.text}</p>{state.result.detail && <p className="mt-1">{state.result.detail}</p>}{state.result.warning && <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 font-medium text-amber-900">{state.result.warning}</p>}{state.result.link && <a className="mt-1 inline-block underline" href={state.result.link}>Karte öffnen</a>}</div></div>}
  </form>;
}
