// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { clsx } from "clsx";

/**
 * Taktiler Segment-Umschalter: warme Naturstein-Schiene mit dunklem
 * Executive-Navy-Aktiv-Pill (spiegelt den Navigationsanker der App wider).
 * Gesamthöhe 36 px (28 px Segment + 2×3 px Innenabstand + Rahmen) wie `.btn`/`.input`.
 */
export const segmentedGroupClass =
  "scrollbar-none inline-flex max-w-full gap-1 overflow-x-auto rounded-lg border border-subtle bg-sunken/85 p-[3px]";

export function segmentClass(active: boolean) {
  return clsx(
    "inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 text-sm font-medium transition-[color,background-color,box-shadow] duration-fast focus-visible:shadow-focus focus-visible:outline-none",
    active
      ? "bg-chrome-bg text-white shadow-sm"
      : "text-neutral-700 hover:bg-surface/75 hover:text-primary",
  );
}
