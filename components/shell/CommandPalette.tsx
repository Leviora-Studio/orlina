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
 * Quick navigation (⌘K / Strg K). Searches only navigation targets already
 * loaded for the current user; no card search and no extra endpoint.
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
        className="flex h-9 w-full items-center gap-3 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.06] px-[11px] text-sm text-[#9FB3D4] transition-[background-color,border-color,color] duration-fast hover:border-white/20 hover:bg-white/[0.11] hover:text-white focus-visible:shadow-focus focus-visible:outline-none"
        aria-label="Schnellsuche öffnen"
        data-sidebar-tip={`Suchen (${mac ? "⌘K" : "Strg K"})`}
      >
        <Icon icon={Search} size={16} className="text-[#839AC0]" />
        <span className="sb-expanded-only flex-1 text-left">Suchen…</span>
        <kbd className="sb-expanded-only rounded-md border border-white/15 bg-white/[0.08] px-1.5 py-0.5 tabular-nums text-2xs font-medium text-[#BDCEE9]">
          {mac ? "⌘K" : "Strg K"}
        </kbd>
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-modal flex items-start justify-center px-4 pt-[11vh]" role="presentation">
            <div className="absolute inset-0 animate-fade-in bg-overlay backdrop-blur-[2px]" onClick={close} aria-hidden />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Schnellsuche"
              className="relative w-full max-w-xl animate-dialog-in overflow-hidden rounded-2xl border border-subtle bg-surface shadow-xl"
              onKeyDown={onKeyDown}
            >
              <div className="flex items-center gap-3 border-b border-subtle bg-surface-hover px-4">
                <Icon icon={Search} size={18} className="text-brand-600" />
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
                <kbd className="rounded-md border border-subtle bg-surface px-1.5 py-0.5 tabular-nums text-2xs font-medium text-muted shadow-xs">
                  Esc
                </kbd>
              </div>
              <ul ref={listRef} id="command-palette-results" role="listbox" className="max-h-[52vh] overflow-y-auto p-2">
                {results.length === 0 && <li className="px-3 py-10 text-center text-small text-muted">Keine Treffer für „{query}“.</li>}
                {results.map((entry, index) => {
                  const header = entry.group !== lastGroup ? entry.group : null;
                  lastGroup = entry.group;
                  return (
                    <li key={entry.id} role="presentation">
                      {header && (
                        <div className="px-3 pb-1 pt-3 text-2xs font-semibold uppercase tracking-[0.06em] text-muted first:pt-1.5">
                          {header}
                        </div>
                      )}
                      <button
                        type="button"
                        id={`command-entry-${entry.id}`}
                        role="option"
                        aria-selected={index === active}
                        data-index={index}
                        onMouseMove={() => setActive(index)}
                        onClick={() => go(entry)}
                        className={clsx(
                          "flex h-10 w-full items-center gap-3 rounded-lg px-3 text-left text-sm transition-colors duration-fast",
                          index === active ? "bg-selected text-brand-800" : "text-secondary",
                        )}
                      >
                        <span className={clsx("min-w-0 flex-1 truncate font-medium", index === active ? "text-brand-900" : "text-primary")}>
                          {entry.label}
                        </span>
                        {entry.hint && (
                          <span className={clsx("max-w-[40%] truncate text-xs", index === active ? "text-brand-700" : "text-muted")}>
                            {entry.hint}
                          </span>
                        )}
                        {index === active && <Icon icon={CornerDownLeft} size={14} className="text-brand-600" />}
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
