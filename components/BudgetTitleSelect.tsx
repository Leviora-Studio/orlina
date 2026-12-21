// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { Select } from "@/components/Select";
import type { BudgetTitleOption } from "@/lib/budget-title-catalog";
export function BudgetTitleSelect({ value, onChange, options, preservedValue, disabled, ariaLabel = "Haushaltstitel", davonId = null, onDavonChange, preservedDavonId = null, preservedDavonLabel, davonAriaLabel, placeholder = "Haushaltstitel auswählen", emptyMessage = "Keine Haushaltstitel verfügbar. Bitte die Finanzboard-Zuordnung und dessen Ausgaben im Haushaltsplan prüfen." }: {
  value: string; onChange: (value: string) => void; options: BudgetTitleOption[];
  preservedValue?: string; disabled?: boolean; ariaLabel?: string;
  davonId?: number | null; onDavonChange?: (davonId: number | null) => void;
  preservedDavonId?: number | null; preservedDavonLabel?: string; davonAriaLabel?: string;
  placeholder?: string; emptyMessage?: string;
}) {
  const legacy = !!value && value === preservedValue && !options.some(option => option.value === value);
  const selected = options.find(option => option.value === value);
  const davonOptions = selected?.davon ?? [];
  const legacyDavon = davonId != null && davonId === preservedDavonId && !davonOptions.some(option => option.id === davonId);
  const showDavon = !!onDavonChange && (davonOptions.length > 1 || legacyDavon);
  return <div className="space-y-1.5">
    <Select portal searchable ariaLabel={ariaLabel} searchPlaceholder="Titelnummer oder Bezeichnung suchen …" value={value} disabled={disabled || !options.length} onChange={onChange}
      options={[{ value: "", label: placeholder }, ...(legacy ? [{ value, label: `${value} — Gespeicherter Titel` }] : []), ...options]}/>
    {showDavon && <Select portal searchable ariaLabel={davonAriaLabel ?? `davon-Position für ${ariaLabel}`} searchPlaceholder="davon-Position suchen …" value={davonId != null ? String(davonId) : ""} disabled={disabled} onChange={(next) => onDavonChange!(next ? Number(next) : null)}
      options={[{ value: "", label: "Ohne davon-Position" }, ...(legacyDavon ? [{ value: String(davonId), label: preservedDavonLabel ?? "Gespeicherte davon-Position" }] : []), ...davonOptions.map(option => ({ value: String(option.id), label: option.label }))]}/>}
    {legacy && <p className="text-xs text-slate-500">Der gespeicherte Titel bleibt erhalten; er steht nicht im aktuellen Haushaltsplan.</p>}
    {legacyDavon && <p className="text-xs text-slate-500">Die gespeicherte davon-Position bleibt erhalten; sie steht nicht mehr im aktuellen Haushaltsplan.</p>}
    {!options.length && <p className="text-xs text-amber-800">{emptyMessage}</p>}
  </div>;
}
