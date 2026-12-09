// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState } from "react";
import { formatResolutionNumber, type ResolutionNumbering } from "@/lib/resolutions/numbering";

/**
 * Bausteine der Beschlussnummer mit Live-Vorschau: Präfix · Trennzeichen · Stellen ·
 * Kürzel · nächste Nummer. Felder tragen `name`-Attribute für das umgebende Formular.
 */
export function NumberingFields({ initial }: { initial?: ResolutionNumbering }) {
  const [value, setValue] = useState({
    prefix: initial?.prefix ?? "",
    separator: initial?.separator ?? "-",
    padding: String(initial?.padding ?? 4),
    code: initial?.code ?? "",
    next: String(initial?.next ?? 1),
  });
  const set = (patch: Partial<typeof value>) => setValue((current) => ({ ...current, ...patch }));
  const padding = Math.min(12, Number(value.padding) || 0);
  const next = Math.max(1, Number(value.next) || 1);
  const preview = formatResolutionNumber({ prefix: value.prefix, separator: value.separator, padding, code: value.code }, next);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <label className="block text-sm"><span className="label">Präfix</span>
          <input name="prefix" value={value.prefix} onChange={(e) => set({ prefix: e.target.value })} maxLength={30} className="input" placeholder="Beschluss" autoComplete="off" />
        </label>
        <label className="block text-sm"><span className="label">Trennzeichen</span>
          <input name="separator" value={value.separator} onChange={(e) => set({ separator: e.target.value })} maxLength={3} className="input" placeholder="-" autoComplete="off" />
        </label>
        <label className="block text-sm"><span className="label">Stellen der Zahl</span>
          <input name="padding" value={value.padding} onChange={(e) => set({ padding: e.target.value.replace(/\D/g, "").slice(0, 2) })} inputMode="numeric" className="input" placeholder="4" />
        </label>
        <label className="block text-sm"><span className="label">Kürzel</span>
          <input name="code" value={value.code} onChange={(e) => set({ code: e.target.value })} maxLength={20} className="input" placeholder="KÖT" autoComplete="off" />
        </label>
        <label className="block text-sm"><span className="label">Nächste Zahl</span>
          <input name="next" value={value.next} onChange={(e) => set({ next: e.target.value.replace(/\D/g, "").slice(0, 9) })} inputMode="numeric" className="input" placeholder="1" />
        </label>
      </div>
      <p className="rounded-lg bg-neutral-50 px-3 py-2 text-sm text-secondary">
        Nächste Beschlussnummer: <span className="font-semibold tabular-nums text-brand-700">{preview}</span>
      </p>
      <p className="text-xs text-muted">Aufbau: Präfix, fortlaufende Zahl und Kürzel, verbunden mit dem Trennzeichen; leere Teile entfallen. Die Zahl wird mit führenden Nullen auf die gewählte Stellenzahl aufgefüllt. Bereits vergebene Nummern werden übersprungen und nie geändert.</p>
    </div>
  );
}
