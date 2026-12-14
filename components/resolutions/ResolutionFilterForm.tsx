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
 * per Enter oder Schaltfläche. Aufbau: Suche · Gültigkeit und Auswahlfelder in einer
 * Zeile (mobil: Sortierung und Sichtbarkeit in voller Breite) · Unterregister als
 * Chips darunter.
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
    <form ref={form} action={action} method="get" role="search" aria-label="Beschlüsse durchsuchen" className="card divide-y divide-subtle">
      <div className="space-y-3 p-3 sm:p-4">
        <div className="flex gap-2">
          <label className="relative block min-w-0 flex-1">
            <span className="sr-only">Suche</span>
            <Icon icon={Search} size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input name="q" defaultValue={q} type="search" maxLength={200} className="input h-9 pl-9" placeholder="Nummer, Titel, Beschlusstext oder Sitzung" />
          </label>
          <button className="btn-primary shrink-0">Suchen</button>
        </div>

        <div className="flex flex-wrap items-end gap-x-3 gap-y-3">
          <fieldset className="min-w-0 max-w-full">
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
          <div className="grid w-full grid-cols-2 gap-3 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap">
            <div className="min-w-0 sm:w-36">
              <span className="label">Beschlussjahr</span>
              <Select name="jahr" ariaLabel="Beschlussjahr" defaultValue={year} onChange={submit} options={[{ value: "", label: "Alle Jahre" }, ...years.map((y) => ({ value: String(y), label: String(y) }))]} />
            </div>
            <div className="order-first col-span-2 min-w-0 sm:order-none sm:col-span-1 sm:w-64">
              <span className="label">Sortierung</span>
              <Select name="sort" ariaLabel="Sortierung" defaultValue={sort} onChange={submit} options={[...sorts]} />
            </div>
            {showVisibility && (
              <div className="order-first col-span-2 min-w-0 sm:order-none sm:col-span-1 sm:w-56">
                <span className="label">Sichtbarkeit</span>
                <Select name="sichtbarkeit" ariaLabel="Sichtbarkeit" defaultValue={visibility ?? "all"} onChange={submit} options={[{ value: "all", label: "Öffentliche und interne" }, { value: "public", label: "Nur öffentliche" }, { value: "internal", label: "Nur nicht öffentliche" }]} />
              </div>
            )}
          </div>
          {filtered && (
            <a href={action} className="btn-ghost -mr-1 ml-auto"><Icon icon={X} size={14} />Filter zurücksetzen</a>
          )}
        </div>
      </div>

      {registers.length > 1 && (
        <fieldset className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:gap-3 sm:px-4">
          <legend className="sr-only">Unterregister</legend>
          <span aria-hidden className="shrink-0 text-small font-medium text-neutral-700 sm:pt-1.5">Unterregister</span>
          <input type="hidden" name="rf" value="1" />
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {registers.map((register) => (
              <label key={register.id} className="inline-flex h-8 max-w-full cursor-pointer items-center gap-2 rounded-full border border-strong bg-surface px-3 text-small text-secondary transition-colors duration-fast hover:border-neutral-400 has-[:checked]:border-brand-200 has-[:checked]:bg-brand-50 has-[:checked]:text-brand-800 has-[:focus-visible]:shadow-focus">
                <input type="checkbox" name="r" value={register.id} defaultChecked={selected.has(register.id)} onChange={submit} className="h-3.5 w-3.5 shrink-0 accent-brand-600" />
                <span className="truncate">{register.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
    </form>
  );
}
