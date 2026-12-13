// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useRef } from "react";
import { Search, X } from "lucide-react";
import { Select } from "@/components/Select";
import { Icon } from "@/components/ui/Icon";
import { segmentClass, segmentedGroupClass } from "@/components/ui/Segmented";

type Option = { value: string; label: string };

/**
 * Such- und Filterleiste des Beschlussregisters als GET-Formular (teilbare URLs, auch
 * ohne JavaScript nutzbar). Auswahlfelder schicken das Formular sofort ab; die Suche
 * per Enter oder Schaltfläche.
 */
export function ResolutionFilterForm({
  action, q, status, statuses, sort, sorts, year, years, registers, selectedRegisters, visibility, showVisibility,
}: {
  action: string;
  q: string;
  status: string;
  statuses: readonly Option[];
  sort: string;
  sorts: readonly Option[];
  year: string;
  years: number[];
  registers: { id: number; name: string }[];
  /** null = alle */
  selectedRegisters: number[] | null;
  visibility?: string;
  showVisibility?: boolean;
}) {
  const form = useRef<HTMLFormElement>(null);
  const submit = () => setTimeout(() => form.current?.requestSubmit(), 0);
  const selected = new Set(selectedRegisters ?? registers.map((r) => r.id));
  const filtered = q !== "" || year !== "" || status !== "active" || selectedRegisters !== null || (visibility ?? "all") !== "all" || sort !== "decided_desc";
  return (
    <form ref={form} action={action} method="get" role="search" aria-label="Beschlüsse durchsuchen" className="card space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-64">
          <span className="label">Suche</span>
          <span className="relative block">
            <Icon icon={Search} size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input name="q" defaultValue={q} type="search" maxLength={200} className="input pl-9" placeholder="Nummer, Titel, Beschlusstext oder Sitzung" />
          </span>
        </label>
        <button className="btn-primary">Suchen</button>
      </div>

      <fieldset>
        <legend className="label">Gültigkeit</legend>
        <div className={segmentedGroupClass}>
          {statuses.map((option) => (
            <label key={option.value} className={`${segmentClass(option.value === status)} cursor-pointer has-[:focus-visible]:shadow-focus`}>
              <input type="radio" name="status" value={option.value} defaultChecked={option.value === status} onChange={submit} className="sr-only" />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>

      {registers.length > 1 && (
        <fieldset>
          <legend className="label">Unterregister</legend>
          <input type="hidden" name="rf" value="1" />
          <div className="flex flex-wrap gap-2">
            {registers.map((register) => (
              <label key={register.id} className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-strong px-3 text-small text-secondary has-[:checked]:border-brand-200 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-800 has-[:focus-visible]:shadow-focus">
                <input type="checkbox" name="r" value={register.id} defaultChecked={selected.has(register.id)} onChange={submit} className="h-3.5 w-3.5 accent-brand-600" />
                {register.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <span className="label">Beschlussjahr</span>
          <Select name="jahr" ariaLabel="Beschlussjahr" defaultValue={year} onChange={submit} options={[{ value: "", label: "Alle Jahre" }, ...years.map((y) => ({ value: String(y), label: String(y) }))]} />
        </div>
        <div>
          <span className="label">Sortierung</span>
          <Select name="sort" ariaLabel="Sortierung" defaultValue={sort} onChange={submit} options={[...sorts]} />
        </div>
        {showVisibility && (
          <div>
            <span className="label">Sichtbarkeit</span>
            <Select name="sichtbarkeit" ariaLabel="Sichtbarkeit" defaultValue={visibility ?? "all"} onChange={submit} options={[{ value: "all", label: "Öffentliche und interne" }, { value: "public", label: "Nur öffentliche" }, { value: "internal", label: "Nur nicht öffentliche" }]} />
          </div>
        )}
      </div>
      {filtered && (
        <a href={action} className="inline-flex items-center gap-1 text-small text-link hover:underline"><Icon icon={X} size={14} />Filter zurücksetzen</a>
      )}
    </form>
  );
}
