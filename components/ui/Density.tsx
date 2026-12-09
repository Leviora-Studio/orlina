// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useState } from "react";
import { Rows3, Rows4 } from "lucide-react";
import { Icon } from "./Icon";
import { segmentClass, segmentedGroupClass } from "./Segmented";

export type Density = "comfortable" | "compact";

/** Persönliche Tabellendichte (lokal im Browser, DESIGN.md §6.6). */
export function useDensity(storageKey: string): [Density, (value: Density) => void] {
  const [density, setDensity] = useState<Density>("comfortable");
  useEffect(() => {
    const stored = window.localStorage.getItem(storageKey);
    if (stored === "compact" || stored === "comfortable") setDensity(stored);
  }, [storageKey]);
  return [density, (value) => { setDensity(value); window.localStorage.setItem(storageKey, value); }];
}

export function DensityToggle({ value, onChange }: { value: Density; onChange: (value: Density) => void }) {
  return (
    <div className={segmentedGroupClass} role="group" aria-label="Zeilenhöhe">
      <button type="button" aria-pressed={value === "comfortable"} title="Komfortabel" aria-label="Komfortable Zeilen" className={segmentClass(value === "comfortable")} onClick={() => onChange("comfortable")}>
        <Icon icon={Rows3} />
      </button>
      <button type="button" aria-pressed={value === "compact"} title="Kompakt" aria-label="Kompakte Zeilen" className={segmentClass(value === "compact")} onClick={() => onChange("compact")}>
        <Icon icon={Rows4} />
      </button>
    </div>
  );
}
