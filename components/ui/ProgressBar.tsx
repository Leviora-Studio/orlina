// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { clsx } from "clsx";

/**
 * Budget/usage bar (DESIGN.md §6.15): brand below 85 %, warning up to 100 %,
 * danger above. Optional time marker (share of the year) as orientation.
 */
export function ProgressBar({ value, max, marker, className, label }: { value: number; max: number; marker?: number; className?: string; label?: string }) {
  const ratio = max > 0 ? value / max : value > 0 ? 2 : 0;
  const width = Math.max(0, Math.min(1, ratio)) * 100;
  const color = ratio > 1 ? "bg-danger-600" : ratio >= 0.85 ? "bg-warning-600" : "bg-brand-500";
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(max, 0)}
      aria-valuenow={Math.max(value, 0)}
      className={clsx("relative h-2 w-full overflow-hidden rounded-full bg-neutral-100", className)}
    >
      <div className={clsx("h-full rounded-full transition-[width] duration-slow ease-out", color)} style={{ width: `${width}%` }} />
      {marker != null && marker >= 0 && marker <= 1 && (
        <span className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full bg-neutral-900/60" style={{ left: `${marker * 100}%` }} title={`Zeitanteil ${Math.round(marker * 100)} %`} />
      )}
    </div>
  );
}
