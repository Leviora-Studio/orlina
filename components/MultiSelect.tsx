// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { clsx } from "clsx";
import { Check, ChevronsUpDown } from "lucide-react";
import { Icon } from "./ui/Icon";
import { AnchoredPopover } from "./AnchoredPopover";
import type { SelectOption } from "./Select";

/**
 * Mehrfachauswahl im selben Erscheinungsbild wie `Select` (DESIGN.md §6.3):
 * gleicher 36-px-Auslöser mit Doppelpfeil, gleiches Menü mit Haken rechts.
 * Das Menü bleibt beim Umschalten offen; die Auswahl steht als Text im Feld.
 */
export function MultiSelect({
  options,
  values,
  onToggle,
  placeholder = "Bitte wählen…",
  disabled,
  className,
  id,
  searchable = false,
  searchPlaceholder = "Suchen…",
  ariaLabel,
  portal = true,
}: {
  options: SelectOption[];
  values: string[];
  onToggle: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  ariaLabel?: string;
  portal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const menuId = useId();
  const [active, setActive] = useState(0);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current && !ref.current.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  useEffect(() => {
    if (open && searchable) {
      setQuery("");
      searchRef.current?.focus();
    }
  }, [open, searchable]);

  useEffect(() => setActive(0), [open, query]);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function close() {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  }

  const selectedLabels = options.filter((o) => values.includes(o.value)).map((o) => o.label);
  const summary = selectedLabels.join(", ");
  const q = query.trim().toLowerCase();
  const visibleOptions = searchable && q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;

  // ↑/↓ navigieren, Enter/Leertaste schalten um, Esc schließt.
  function handleKey(e: ReactKeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, visibleOptions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      const opt = visibleOptions[active];
      if (opt) onToggle(opt.value);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  const menu = (
    <div
      ref={menuRef}
      className={`${portal ? "" : "absolute z-popover mt-1.5 "}w-full animate-pop-in rounded-xl border border-subtle bg-surface p-1.5 text-sm shadow-lg`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      {searchable && (
        <div className="-mx-1.5 -mt-1.5 mb-1.5 border-b border-subtle bg-surface-hover p-2">
          <input
            ref={searchRef}
            autoFocus={portal}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKey}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="h-8 w-full rounded-lg border border-strong bg-surface px-2.5 text-sm text-primary placeholder:text-disabled focus:border-brand-500 focus:outline-none"
          />
        </div>
      )}
      <ul id={menuId} role="listbox" aria-multiselectable="true" aria-label={ariaLabel} className="max-h-60 overflow-auto">
        {visibleOptions.length === 0 ? (
          <li className="px-2.5 py-2 text-small text-muted">Keine Treffer</li>
        ) : (
          visibleOptions.map((o, idx) => {
            const selected = values.includes(o.value);
            return (
              <li key={o.value}>
                <button
                  ref={idx === active ? activeRef : null}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => onToggle(o.value)}
                  onMouseEnter={() => setActive(idx)}
                  className={clsx(
                    "flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-fast",
                    idx === active && "bg-neutral-50",
                    selected ? "bg-selected font-medium text-brand-800" : "text-primary",
                  )}
                >
                  <span className="min-w-0 break-words">{o.label}</span>
                  {selected && <Icon icon={Check} size={14} className="text-brand-600" />}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );

  return (
    <div ref={ref} className={clsx("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={summary || undefined}
        disabled={disabled}
        // Wie Select: Tastatur-„Klicks" (detail 0) übernimmt onKeyDown.
        onClick={(e) => {
          if (e.detail === 0) return;
          if (!disabled) setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!open) {
            if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setOpen(true);
            }
          } else {
            handleKey(e);
          }
        }}
        className={clsx(
          "flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-strong bg-surface px-3 text-left text-sm text-primary shadow-xs transition-[border-color,box-shadow] duration-fast hover:border-neutral-400 focus:outline-none focus-visible:border-brand-500 focus-visible:shadow-focus",
          open && "border-brand-500 shadow-focus",
          disabled && "cursor-not-allowed border-subtle bg-neutral-50 text-secondary hover:border-subtle",
        )}
      >
        <span className={clsx("truncate", !summary && "text-disabled")}>{summary || placeholder}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {selectedLabels.length > 1 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-100 px-1.5 text-2xs font-semibold tabular-nums text-secondary">
              {selectedLabels.length}
            </span>
          )}
          <Icon icon={ChevronsUpDown} className="text-muted" />
        </span>
      </button>

      {open && (portal ? <AnchoredPopover anchor={ref}>{menu}</AnchoredPopover> : menu)}
    </div>
  );
}
