// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { clsx } from "clsx";
import { CornerDownLeft, Search } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { PaletteEntry } from "./nav-items";

function normalize(value: string) {
  return value.toLocaleLowerCase("de-DE").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Opens the single palette instance from elsewhere (mobile header). */
export const OPEN_SEARCH_EVENT = "orlina:open-search";

/**
 * Quick navigation (⌘K / Strg K), DESIGN.md §4.1. Searches only navigation
 * targets that the layout already loaded for the current user; no card search
 * and no extra endpoint. Rendered once (in the sidebar); its trigger adapts to
 * the expanded sidebar and the icon rail.
 */
export function CommandPalette({ entries }: { entries: PaletteEntry[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [mac, setMac] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const results = useMemo(() => {
    const needle = normalize(query.trim());
    const matches = needle
      ? entries.filter((entry) => normalize(`${entry.label} ${entry.hint} ${entry.group}`).includes(needle))
      : entries;
    return matches.slice(0, 60);
  }, [entries, query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function go(entry: PaletteEntry | undefined) {
    if (!entry) return;
    setOpen(false);
    router.push(entry.href);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(results.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(results[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  let lastGroup = "";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-full items-center gap-3 whitespace-nowrap rounded-md border border-subtle bg-neutral-50 px-[11px] text-sm text-muted transition-colors duration-fast hover:border-strong hover:text-secondary focus-visible:shadow-focus focus-visible:outline-none"
        aria-label="Schnellsuche öffnen"
        data-sidebar-tip={`Suchen (${mac ? "⌘K" : "Strg K"})`}
      >
        <Icon icon={Search} size={16} />
        <span className="sb-expanded-only flex-1 text-left">Suchen…</span>
        <kbd className="sb-expanded-only rounded border border-subtle bg-surface px-1.5 tabular-nums text-2xs font-medium text-muted">{mac ? "⌘K" : "Strg K"}</kbd>
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-modal flex items-start justify-center px-4 pt-[12vh]" role="presentation">
            <div className="absolute inset-0 bg-overlay animate-fade-in" onClick={close} aria-hidden />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Schnellsuche"
              className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-subtle bg-surface shadow-xl animate-dialog-in"
              onKeyDown={onKeyDown}
            >
              <div className="flex items-center gap-3 border-b border-subtle px-4">
                <Icon icon={Search} size={18} className="text-muted" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  placeholder="Board, Sitzung, Seite suchen…"
                  aria-label="Suchbegriff"
                  aria-controls="command-palette-results"
                  aria-activedescendant={results[active] ? `command-entry-${results[active].id}` : undefined}
                  className="h-14 flex-1 bg-transparent text-base text-primary outline-none placeholder:text-disabled"
                />
                <kbd className="rounded border border-subtle bg-neutral-50 px-1.5 tabular-nums text-2xs text-muted">Esc</kbd>
              </div>
              <ul ref={listRef} id="command-palette-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-2">
                {results.length === 0 && <li className="px-3 py-8 text-center text-small text-muted">Keine Treffer für „{query}“.</li>}
                {results.map((entry, index) => {
                  const header = entry.group !== lastGroup ? entry.group : null;
                  lastGroup = entry.group;
                  return (
                    <li key={entry.id} role="presentation">
                      {header && <div className="px-3 pb-1 pt-3 text-xs font-medium text-muted first:pt-1">{header}</div>}
                      <button
                        type="button"
                        id={`command-entry-${entry.id}`}
                        role="option"
                        aria-selected={index === active}
                        data-index={index}
                        onMouseMove={() => setActive(index)}
                        onClick={() => go(entry)}
                        className={clsx(
                          "flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm",
                          index === active ? "bg-neutral-100 text-primary" : "text-secondary",
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate font-medium text-primary">{entry.label}</span>
                        {entry.hint && <span className="max-w-[40%] truncate text-xs text-muted">{entry.hint}</span>}
                        {index === active && <Icon icon={CornerDownLeft} size={14} className="text-muted" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
