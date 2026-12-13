// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import type { ReactNode } from "react";

export type SettingsNavItem = { id: string; label: string; hint?: ReactNode; warn?: boolean };
export type SettingsNavGroup = { label: string; items: SettingsNavItem[] };

function reveal(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  if (target instanceof HTMLDetailsElement && !target.open) target.open = true;
  target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  target.classList.remove("animate-ring-fade");
  void target.offsetWidth;
  target.classList.add("animate-ring-fade");
  history.replaceState(null, "", `#${id}`);
}

/** Section navigation with state hints (An/Aus, counts, warnings). Desktop only. */
export function SettingsNav({ groups, reserve = false }: { groups: SettingsNavGroup[]; reserve?: boolean }) {
  const visible = groups.filter((group) => group.items.length > 0);
  // `reserve`: Platz in der Rasterspalte halten, solange die Bereiche noch gelesen werden.
  if (!visible.length) return reserve ? <div aria-hidden="true" className="hidden lg:block" /> : null;
  return (
    <nav aria-label="Einstellungsbereiche" className={`settings-nav hidden lg:block${reserve ? " animate-fade-in" : ""}`}>
      <div className="space-y-4 rounded-xl border border-subtle bg-surface p-3 shadow-xs">
        {visible.map((group) => (
          <div key={group.label}>
            {/* Beschriftungen als generierter Inhalt: Bereichsnamen bleiben im Seitentext eindeutig (Suche, Tests), die Links tragen ihren Namen per aria-label. */}
            <div aria-hidden="true" data-label={group.label} className="mb-1 px-2.5 text-2xs font-semibold uppercase tracking-[0.06em] text-muted before:content-[attr(data-label)]" />
            <ul aria-label={group.label} className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.id}>
                  <a
                    href={`#${item.id}`}
                    aria-label={item.warn ? `${item.label} (Prüfen)` : item.label}
                    onClick={(event) => {
                      event.preventDefault();
                      reveal(item.id);
                    }}
                    className="flex min-h-[34px] items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-sm font-medium text-secondary transition-colors duration-fast hover:bg-neutral-50 hover:text-primary"
                  >
                    <span aria-hidden="true" data-label={item.label} className="min-w-0 truncate before:content-[attr(data-label)]" />
                    {item.warn ? (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-danger-600" aria-hidden="true" />
                    ) : item.hint != null ? (
                      typeof item.hint === "string" || typeof item.hint === "number" ? (
                      <span aria-hidden="true" data-label={String(item.hint)} className="shrink-0 rounded-full bg-neutral-100 px-1.5 py-0.5 text-2xs font-medium tabular-nums text-muted before:content-[attr(data-label)]" />
                    ) : (
                      <span aria-hidden="true" className="shrink-0 text-xs font-normal tabular-nums text-muted">{item.hint}</span>
                    )
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
