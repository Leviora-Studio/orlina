// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useState, type ReactNode } from "react";

export function FinanceTabs({
  tabs,
}: {
  tabs: { key: string; label: string; content: ReactNode }[];
}) {
  const [active, setActive] = useState(0);
  return (
    <div>
      <div className="scrollbar-none mb-5 flex gap-6 overflow-x-auto overflow-y-hidden border-b border-subtle">
        {tabs.map((t, i) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setActive(i)}
            aria-pressed={i === active}
            className={`-mb-px inline-flex h-11 shrink-0 items-center whitespace-nowrap border-b-2 text-sm font-medium transition-colors duration-fast focus-visible:shadow-focus focus-visible:outline-none ${
              i === active
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-secondary hover:border-neutral-300 hover:text-primary"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs[active]?.content}
    </div>
  );
}
