// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { Breadcrumbs, type Crumb } from "./Breadcrumbs";
import { StickyHeaderFrame } from "./StickyHeaderFrame";
import { ACTION_ROW } from "./action-row";

/** Aktionsleiste im Seitenkopf; auch für eigene Köpfe nutzbar (z. B. Kassenbuch). */
export const HEADER_ACTIONS = `${ACTION_ROW} w-full sm:w-auto sm:shrink-0 sm:justify-end`;

/**
 * Shared page header (DESIGN.md §5.1): breadcrumbs, one h1, optional badges,
 * description, meta line and actions (max. one primary, right-most), optional
 * tabs closing the header. `sticky` hält den Kopf auf großen Bildschirmen
 * oben fest (Einstellungsseiten).
 */
export function PageHeader({
  title,
  breadcrumbs,
  badges,
  description,
  meta,
  actions,
  tabs,
  className,
  sticky = false,
}: {
  title: ReactNode;
  breadcrumbs?: Crumb[];
  badges?: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  tabs?: ReactNode;
  className?: string;
  sticky?: boolean;
}) {
  const header = (
    <header className={`${sticky ? "" : "mb-6 "}${tabs ? "border-b border-subtle" : "border-b border-subtle pb-5"} ${className ?? ""}`}>
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} className="mb-2.5" />}
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 break-words text-2xl font-bold tracking-tight text-primary">
            <span className="min-w-0 break-words">{title}</span>
            {badges}
          </h1>
          {description && <div className="mt-1.5 max-w-prose text-sm text-secondary">{description}</div>}
          {meta && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted">{meta}</div>}
        </div>
        {actions && <div className={HEADER_ACTIONS}>{actions}</div>}
      </div>
      {tabs && <div className="mt-4 -mb-px">{tabs}</div>}
    </header>
  );
  return sticky ? <StickyHeaderFrame>{header}</StickyHeaderFrame> : header;
}
