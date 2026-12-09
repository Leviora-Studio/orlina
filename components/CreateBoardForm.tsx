// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Select } from "@/components/Select";
import { Callout } from "@/components/ui/Callout";
import { createBoardAction, type State } from "@/app/intern/board/actions";

export function CreateBoardForm({
  templates,
}: {
  templates: { id: number; name: string }[];
}) {
  const [state, action, pending] = useActionState(
    createBoardAction,
    {} as State,
  );

  return (
    <form action={action} noValidate className="card space-y-5 overflow-hidden p-5 sm:p-6">
      <div>
        <label htmlFor="b-name" className="label">
          Board-Name
        </label>
        <input id="b-name" name="name" className="input" required autoFocus />
      </div>
      <div>
        <label htmlFor="b-desc" className="label">
          Beschreibung <span className="font-normal text-muted">(optional)</span>
        </label>
        <textarea id="b-desc" name="description" className="input" rows={3} />
      </div>

      <div>
        <label className="label">Template (Spalten-Vorlage)</label>
        {templates.length > 0 ? (
          <Select
            name="templateId"
            defaultValue={String(templates[0].id)}
            options={templates.map((t) => ({
              value: String(t.id),
              label: t.name,
            }))}
          />
        ) : (
          <Callout tone="warning">
            Noch keine Templates vorhanden — das Board wird ohne Spalten
            erstellt. Templates verwaltet der Admin unter{" "}
            <Link href="/vorlagen/boards" className="font-medium underline">
              Vorlagen › Boardvorlagen
            </Link>
            .
          </Callout>
        )}
      </div>

      {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
      <p className="text-small text-muted">
        Normale Boards haben einen allgemeinen Dateibereich. Antragsboards erstellt die Administration im Admin Panel. Die Spalten kommen aus dem gewählten Template. Du bist Eigentümer und
        kannst danach alles in den Board-Einstellungen anpassen.
      </p>
      <div className="-mx-5 -mb-5 flex justify-end border-t border-subtle bg-neutral-25 px-5 py-3 sm:-mx-6 sm:-mb-6 sm:px-6">
        <button type="submit" disabled={pending} className="btn-primary">
          Board erstellen
        </button>
      </div>
    </form>
  );
}
