// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { clsx } from "clsx";

export const tabListClass = "scrollbar-none flex gap-1 overflow-x-auto overflow-y-hidden border-b border-subtle";

export function tabClass(active: boolean) {
  return clsx(
    "relative -mb-px inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none",
    active
      ? "border-brand-600 font-semibold text-brand-700"
      : "border-transparent text-secondary hover:border-neutral-300 hover:text-primary",
  );
}

/** Route tabs with underline indicator (DESIGN.md §6.11). */
export function NavTabs({ tabs, label }: { tabs: { href: string; label: ReactNode; exact?: boolean }[]; label: string }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label={label} className={tabListClass}>
      {tabs.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        return (
          <Link key={tab.href} href={tab.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
