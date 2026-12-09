// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useActionState, useState } from "react";
import { Select } from "@/components/Select";
import { saveBoardAccountsAction } from "@/app/intern/board/[id]/einstellungen/account-actions";

/** Erlaubte Konten für Einplanungen und Standardkonto eines Antragsboards. */
export function BoardAccountsForm({ boardId, accounts, allowedIds, defaultAccountId, yearScoped = false }: {
  boardId: number;
  /** Board gehört zu einem Haushaltsjahr: nur dessen Konten stehen zur Auswahl. */
  yearScoped?: boolean;
  accounts: { id: number; name: string }[];
  allowedIds: number[];
  defaultAccountId: number | null;
}) {
  const [state, action, pending] = useActionState(saveBoardAccountsAction.bind(null, boardId), {} as { error?: string; success?: string });
  const [selected, setSelected] = useState(allowedIds);
  const [defaultId, setDefaultId] = useState(defaultAccountId ? String(defaultAccountId) : "");
  const defaultOptions = selected.length ? accounts.filter((a) => selected.includes(a.id)) : accounts;
  return (
    <form noValidate action={action} onReset={(event) => event.preventDefault()} className="space-y-4">
      <p className="text-sm text-slate-600">
        Auf Karten dieses Boards kann nur auf die ausgewählten Konten eingeplant werden. Die Anträge
        erscheinen in der Finanzübersicht des jeweiligen Kontos und Haushaltsjahres. Ohne Auswahl sind
        alle Konten möglich. Bereits gespeicherte Einplanungen bleiben unverändert.
        {yearScoped && " Zur Auswahl stehen die Konten des Haushaltsjahres dieses Boards (Admin → Jahre-Übersicht)."}
      </p>
      {yearScoped && !accounts.length && <p className="text-sm text-warning-800">Dem Haushaltsjahr sind noch keine Konten zugeordnet.</p>}
      <fieldset disabled={pending}>
        <legend className="label">Konten für Einplanungen</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {accounts.map((account) => (
            <label key={account.id} className="flex gap-2 rounded-lg bg-slate-50 p-3 text-sm">
              <input
                type="checkbox"
                name="accountId"
                value={account.id}
                checked={selected.includes(account.id)}
                onChange={(event) => {
                  const next = event.target.checked ? [...selected, account.id] : selected.filter((id) => id !== account.id);
                  setSelected(next);
                  if (defaultId && next.length && !next.includes(Number(defaultId))) setDefaultId(next.length === 1 ? String(next[0]) : "");
                }}
              />
              {account.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor={`default-account-${boardId}`} className="label">Standardkonto</label>
        <Select
          id={`default-account-${boardId}`}
          name="defaultAccountId"
          value={defaultId}
          onChange={setDefaultId}
          options={[{ value: "", label: "— kein Standardkonto —" }, ...defaultOptions.map((a) => ({ value: String(a.id), label: a.name }))]}
        />
        <p className="mt-1 text-sm text-slate-500">Wird bei neuen Einplanungen vorausgewählt.</p>
      </div>
      <button disabled={pending} className="btn-primary">Speichern</button>
      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-green-700">{state.success}</p>}
    </form>
  );
}
