// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";

/**
 * Ausklappbarer Einstellungs-Block (natives <details>, kein Client-JS).
 * Standardmäßig eingeklappt — sorgt für eine übersichtliche Settings-Seite.
 * `id` macht den Bereich über die Einstellungsnavigation erreichbar,
 * `status` zeigt den Zustand schon im eingeklappten Kopf (DESIGN.md §5.4).
 */
export function CollapsibleSection({
  title,
  children,
  className,
  contentClassName,
  defaultOpen,
  id,
  description,
  status,
  tone,
  group,
  hint,
}: {
  title: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  defaultOpen?: boolean;
  id?: string;
  description?: ReactNode;
  status?: ReactNode;
  tone?: "danger";
  /** Gruppe in der automatischen Einstellungsnavigation. */
  group?: string;
  /** Kurzer Zustand in der Navigation (z. B. „An“, Anzahl). */
  hint?: string | number;
}) {
  const sectionId = id ?? `bereich-${title.toLocaleLowerCase("de-DE").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
  return (
    <details
      id={sectionId}
      data-settings-section={title}
      data-settings-group={group}
      data-settings-hint={hint != null ? String(hint) : undefined}
      className={`collapsible card scroll-mt-20 transition-[border-color,box-shadow] duration-fast open:border-strong md:scroll-mt-6 ${tone === "danger" ? "border-danger-200 open:border-danger-300" : ""} ${className ?? ""}`}
      {...(defaultOpen ? { open: true } : {})}
    >
      {/* Padding liegt auf dem summary → die ganze (eingeklappte) Box ist klickbar. */}
      <summary className="group flex cursor-pointer select-none items-center justify-between gap-3 rounded-xl px-5 py-4 transition-colors duration-fast hover:bg-surface-hover focus-visible:shadow-focus focus-visible:outline-none">
        <span className="min-w-0">
          <span className={`block text-base font-semibold ${tone === "danger" ? "text-danger-800" : "text-primary"}`}>{title}</span>
          {description && <span className="mt-0.5 block text-small font-normal text-muted">{description}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          {status}
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-50 text-muted ring-1 ring-inset ring-subtle transition-colors duration-fast group-hover:bg-neutral-100 group-hover:text-primary">
            <svg
              className="chev h-4 w-4 shrink-0 transition-transform duration-base"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden
            >
              <path
                d="M6 8l4 4 4-4"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </span>
      </summary>
      <div className={`border-t border-subtle px-5 pb-5 pt-4 ${contentClassName ?? ""}`}>{children}</div>
    </details>
  );
}
