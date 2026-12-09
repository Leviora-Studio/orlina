// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState } from "react";
import { savePortalSettingsAction, saveOfferThresholdAction } from "@/app/admin/finanzantraege-formular/actions";
import { centsToInput } from "@/lib/money";

type State = { error?: string; success?: string };
const Feedback = ({ state }: { state: State }) => <>{state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}{state.success && <p role="status" className="text-sm text-green-700">{state.success}</p>}</>;

export function PortalSettingsForm({ revision, declarationText, declarationVersion, privacyUrl }: { revision: number; declarationText: string; declarationVersion: number; privacyUrl: string | null }) {
  const [state, action, pending] = useActionState(savePortalSettingsAction.bind(null, revision), {} as State);
  return <form action={action} noValidate onReset={(event) => event.preventDefault()} className="space-y-3">
    <label className="block text-sm font-medium">Erklärungstext bei der Einreichung (Version {declarationVersion})
      <textarea name="declarationText" defaultValue={declarationText} className="input mt-1 min-h-64 font-normal" maxLength={10000} /></label>
    <p className="text-xs text-slate-500">Absätze durch eine Leerzeile trennen. **Text** wird als Überschrift dargestellt. Ein Absatz, der mit „[Anlage B]“ beginnt, erscheint nur bei Anträgen mit Kauf auf Quittung. Jede Textänderung erhöht die Version; bereits eingereichte Anträge behalten ihren Text.</p>
    <label className="block text-sm font-medium">Link zur Datenschutzerklärung (optional)<input name="privacyUrl" type="url" defaultValue={privacyUrl ?? ""} className="input mt-1 font-normal" placeholder="https://…" /></label>
    <button className="btn-primary" disabled={pending}>Speichern</button>
    <Feedback state={state} />
  </form>;
}

export function OfferThresholdForm({ locationId, cents }: { locationId: number; cents: number }) {
  const [state, action, pending] = useActionState(saveOfferThresholdAction.bind(null, locationId), {} as State);
  return <form action={action} noValidate onReset={(event) => event.preventDefault()} className="flex flex-wrap items-end gap-2">
    <label className="text-sm">Vergleichsangebote ab (Kauf auf Rechnung)<span className="relative mt-1 block"><input name="threshold" inputMode="decimal" defaultValue={centsToInput(cents)} className="input w-32 pr-8 text-right" /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">€</span></span></label>
    <button className="btn-secondary" disabled={pending}>Speichern</button>
    <Feedback state={state} />
  </form>;
}
