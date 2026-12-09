// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState } from "react";
import { FileInput } from "@/components/FileInput";
import { compromiseSealAction, generateSealAction, uploadSealAction } from "@/app/admin/siegel/actions";

type State = { error?: string; success?: string };
const Feedback = ({ state }: { state: State }) => <>{state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}{state.success && <p role="status" className="text-sm text-green-700">{state.success}</p>}</>;

export function GenerateSealForm({ organization, hasActive }: { organization: string; hasActive: boolean }) {
  const [state, action, pending] = useActionState(generateSealAction, {} as State);
  return <form action={action} noValidate className="space-y-3">
    <label className="block text-sm">Organisation (steht im Zertifikat)<input name="organization" defaultValue={organization} maxLength={100} className="input mt-1" /></label>
    <p className="text-sm text-slate-500">Orlina erzeugt ein selbst signiertes Zertifikat (RSA 3072, 10 Jahre gültig). {hasActive ? "Das bisherige Zertifikat siegelt danach keine neuen Anträge mehr; seine Siegel bleiben gültig." : ""} Umlaute werden im Zertifikat umschrieben.</p>
    <label className="block text-sm">Zur Bestätigung <strong>ERZEUGEN</strong> eingeben<input name="confirmation" className="input mt-1" autoComplete="off" /></label>
    <button className="btn-primary" disabled={pending}>{pending ? "Wird erzeugt …" : "Zertifikat erzeugen"}</button>
    <Feedback state={state} />
  </form>;
}

export function UploadSealForm() {
  const [state, action, pending] = useActionState(uploadSealAction, {} as State);
  return <form action={action} noValidate className="space-y-3">
    <p className="text-sm text-slate-500">Optional, z. B. für ein Zertifikat aus der DFN-PKI über das Rechenzentrum. Dann verschwindet der gelbe Hinweis „Identität unbekannt“ bei neuen Anträgen.</p>
    <FileInput name="file" accept=".p12,.pfx,application/x-pkcs12" />
    <label className="block text-sm">Passwort der .p12<input name="passphrase" type="password" className="input mt-1" autoComplete="off" /></label>
    <label className="block text-sm">Zur Bestätigung <strong>ERSETZEN</strong> eingeben<input name="confirmation" className="input mt-1" autoComplete="off" /></label>
    <button className="btn-secondary" disabled={pending}>{pending ? "Wird hochgeladen …" : "Zertifikat hochladen"}</button>
    <Feedback state={state} />
  </form>;
}

export function CompromiseSealForm({ id }: { id: number }) {
  const [state, action, pending] = useActionState(compromiseSealAction.bind(null, id), {} as State);
  return <form action={action} noValidate className="mt-3 flex flex-wrap items-end gap-2">
    <label className="text-sm">Zur Bestätigung <strong>KOMPROMITTIERT</strong> eingeben<input name="confirmation" className="input mt-1" autoComplete="off" /></label>
    <button className="btn-danger btn-sm" disabled={pending}>Als kompromittiert markieren</button>
    <Feedback state={state} />
  </form>;
}
