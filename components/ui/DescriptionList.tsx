// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { clsx } from "clsx";

/** Key/value list (DESIGN.md §6.8). `stacked` for side panels, otherwise two columns. */
export function DescriptionList({ items, stacked, className }: { items: { label: ReactNode; value: ReactNode; key?: string }[]; stacked?: boolean; className?: string }) {
  if (stacked) {
    return (
      <dl className={clsx("space-y-3", className)}>
        {items.map((item, index) => (
          <div key={item.key ?? index} className="min-w-0">
            <dt className="text-xs font-medium text-muted">{item.label}</dt>
            <dd className="mt-0.5 break-words text-sm text-primary">{item.value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl className={clsx("grid gap-x-4 gap-y-2.5 sm:grid-cols-[10rem_minmax(0,1fr)]", className)}>
      {items.map((item, index) => (
        <div key={item.key ?? index} className="contents">
          <dt className="text-small text-muted sm:pt-px">{item.label}</dt>
          <dd className="break-words text-sm text-primary">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
