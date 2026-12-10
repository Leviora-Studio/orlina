// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { clsx } from "clsx";
import type { LucideIcon } from "lucide-react";
import { Inbox } from "lucide-react";
import { Icon } from "./Icon";

/** Empty state that explains what the area is for (DESIGN.md §7.4). */
export function EmptyState({
  icon = Inbox,
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div className={clsx("flex flex-col items-center text-center", compact ? "px-4 py-6" : "px-6 py-10", className)}>
      <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-inset ring-brand-200/70">
        <Icon icon={icon} size={22} />
      </span>
      <div className="mt-3.5 text-sm font-semibold text-primary">{title}</div>
      {description && <p className="mt-1 max-w-sm text-small text-muted">{description}</p>}
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
