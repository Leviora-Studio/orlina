// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useState, type ReactNode } from "react";

export type FilterItem = {
  key: string | number;
  /** Worüber gesucht wird (z. B. Name + Eigentümer). */
  search: string;
  /** Bereits (server-)gerendertes Element der Zeile. */
  element: ReactNode;
};

/**
 * Client-seitige Suche über bereits gerenderte Listenzeilen. Die Serverseite
 * baut die `items` (mit Such-Text + fertigem Element); hier wird nur gefiltert.
 */
export function FilterableList({
  items,
  placeholder = "Suchen…",
  emptyText = "Keine Treffer.",
}: {
  items: FilterItem[];
  placeholder?: string;
  emptyText?: string;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? items.filter((it) => it.search.toLowerCase().includes(needle))
    : items;

  return (
    <div className="space-y-3">
      <div className="relative max-w-sm">
        <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="input pl-9"
        />
      </div>
      {filtered.length === 0 ? (
        <p className="rounded-lg border border-dashed border-strong px-5 py-8 text-center text-sm text-muted">{emptyText}</p>
      ) : (
        <div className="space-y-2">
          {filtered.map((it) => (
            <div key={it.key}>{it.element}</div>
          ))}
        </div>
      )}
    </div>
  );
}
