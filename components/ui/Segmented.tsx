// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { clsx } from "clsx";

/**
 * Taktiler Segment-Umschalter: warme Naturstein-Schiene mit dunklem
 * Executive-Navy-Aktiv-Pill (spiegelt den Navigationsanker der App wider).
 */
export const segmentedGroupClass =
  "scrollbar-none inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-subtle bg-sunken/85 p-1";

export function segmentClass(active: boolean) {
  return clsx(
    "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 text-sm font-medium transition-[color,background-color,box-shadow] duration-fast focus-visible:shadow-focus focus-visible:outline-none",
    active
      ? "bg-chrome-bg text-white shadow-sm"
      : "text-neutral-700 hover:bg-surface/75 hover:text-primary",
  );
}
