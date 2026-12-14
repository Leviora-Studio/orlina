// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { ConfirmButton } from "@/components/ConfirmButton";
import { useActionState } from "react";
import { FileInput } from "@/components/FileInput";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { SubmitButton } from "@/components/SubmitButton";
import {
  removeSignatureAction,
  uploadSignatureAction,
  type SignatureState,
} from "@/app/intern/konto/actions";

export function SignatureSettings({
  hasSignature,
  version,
}: {
  hasSignature: boolean;
  version: string;
}) {
  const [state, action] = useActionState<SignatureState, FormData>(
    uploadSignatureAction,
    {},
  );

  return (
    <section className="card p-6">
      <h2 className="mb-1 text-lg font-semibold">Unterschriftsbild (optional)</h2>
      <p className="mb-4 text-sm text-slate-500">
        Wird beim Signieren <strong>zusätzlich zum Namen</strong> in der
        Signatur-Box angezeigt — rein optisch, damit es wie eine Unterschrift
        aussieht. Für die rechtliche Gültigkeit zählt allein die kryptografische
        Signatur. Tipp: PNG mit transparentem Hintergrund.
      </p>

      {hasSignature && (
        <div className="mb-4 rounded-md border border-slate-200 bg-slate-50 p-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/signature?v=${encodeURIComponent(version)}`}
            alt="Unterschrift"
            className="max-h-24 max-w-full bg-white"
          />
          <div className="mt-3"><ConfirmButton action={removeSignatureAction} className="btn-danger-outline btn-sm" label="Unterschriftsbild entfernen" title="Unterschriftsbild entfernen" message="Die gespeicherte Datei wird entfernt. Bereits signierte Dokumente bleiben unverändert." confirmLabel="Entfernen" confirmClassName="btn-danger" requireTyped="ENTFERNEN"/></div>
        </div>
      )}

      <form action={action} className="space-y-3">
        <div className={UPLOAD_ROW}>
          <FileInput
            name="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            label={hasSignature ? "Neues Bild wählen" : "Bild wählen"}
          />
          <SubmitButton className="btn-primary shrink-0">
            {hasSignature ? "Unterschriftsbild ersetzen" : "Unterschriftsbild hinzufügen"}
          </SubmitButton>
        </div>
        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
        {state.success && (
          <p className="text-sm text-green-600">{state.success}</p>
        )}
      </form>
    </section>
  );
}
