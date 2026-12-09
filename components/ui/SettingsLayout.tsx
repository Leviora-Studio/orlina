// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { SettingsNav, type SettingsNavGroup } from "./SettingsNav";

/**
 * Settings page frame (DESIGN.md §5.4): sticky section navigation with
 * state hints on desktop, section cards on the right. Sections stay native
 * `<details>` elements; the navigation opens and scrolls to them.
 */
export function SettingsLayout({ nav, children }: { nav: SettingsNavGroup[]; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[13.75rem_minmax(0,1fr)] lg:gap-8">
      <SettingsNav groups={nav} />
      <div className="min-w-0 max-w-3xl space-y-4">{children}</div>
    </div>
  );
}

export type { SettingsNavGroup };
