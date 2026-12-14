// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { startTransition, useActionState, useEffect, useState, type FormEvent } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { ConfirmFooter } from "@/components/ui/ConfirmParts";
import { ConfirmButton } from "@/components/ConfirmButton";

type State = { error?: string; success?: string };

/**
 * Gültigkeit eines Beschlusses ändern: außer Kraft setzen (Datum wird ausdrücklich
 * eingetragen, nicht automatisch gesetzt), Angaben dazu ändern oder wieder in Kraft setzen.
 */
export function ValidityControl({ repealedOn, repealNote, repealAction, reinstateAction }: {
  repealedOn: string | null;
  repealNote: string | null;
  repealAction: (state: State, data: FormData) => Promise<State>;
  reinstateAction: () => Promise<State>;
}) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(repealedOn ?? "");
  const [state, dispatch, pending] = useActionState(repealAction, {});
  useEffect(() => { if (state.success) setOpen(false); }, [state]);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => dispatch(data));
  }
  return (
    <div className="flex flex-col gap-2">
      <button type="button" className="btn-secondary btn-wrap w-full" onClick={() => { setDate(repealedOn ?? ""); setOpen(true); }}>
        {repealedOn ? "Außer-Kraft-Angaben ändern" : "Außer Kraft setzen …"}
      </button>
      {repealedOn && (
        <ConfirmButton action={reinstateAction} label="Wieder in Kraft setzen" className="btn-secondary btn-wrap w-full" title="Beschluss wieder in Kraft setzen" message="Das Datum „Außer Kraft ab“ und der Hinweis werden entfernt. Der Beschluss gilt danach wieder als in Kraft, auch öffentlich." confirmLabel="Wieder in Kraft setzen" />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={repealedOn ? "Außer-Kraft-Angaben ändern" : "Beschluss außer Kraft setzen"}>
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          <p className="text-sm text-secondary">Trage ein, ab wann der Beschluss nicht mehr gilt, etwa das Datum des aufhebenden Beschlusses. Liegt das Datum in der Zukunft, bleibt der Beschluss bis dahin in Kraft.</p>
          <div>
            <span className="label">Außer Kraft ab</span>
            <DatePicker name="repealedOn" value={date} onChange={setDate} portal ariaLabel="Außer Kraft ab" />
          </div>
          <label className="block text-sm"><span className="label">Hinweis (optional, öffentlich sichtbar)</span>
            <textarea name="repealNote" defaultValue={repealNote ?? ""} maxLength={2000} rows={3} className="input" placeholder="z. B. Aufgehoben durch Beschluss-0042-KÖT" />
          </label>
          {state.error && <p role="alert" className="text-sm text-danger-700">{state.error}</p>}
          <ConfirmFooter>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>Abbrechen</button>
            <button className="btn-primary" disabled={pending || !date}>{pending ? "Wird gespeichert …" : "Speichern"}</button>
          </ConfirmFooter>
        </form>
      </Modal>
    </div>
  );
}
