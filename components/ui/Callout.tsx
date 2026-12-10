// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { clsx } from "clsx";
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { Icon } from "./Icon";

export type CalloutTone = "info" | "warning" | "danger" | "success" | "neutral";

const TONES: Record<CalloutTone, { box: string; icon: string; glyph: LucideIcon }> = {
  info: { box: "border-brand-200 bg-brand-50 text-brand-900", icon: "text-brand-600", glyph: Info },
  warning: { box: "border-warning-200 bg-warning-50 text-warning-800", icon: "text-warning-600", glyph: TriangleAlert },
  danger: { box: "border-danger-200 bg-danger-50 text-danger-800", icon: "text-danger-600", glyph: CircleAlert },
  success: { box: "border-success-200 bg-success-50 text-success-800", icon: "text-success-600", glyph: CircleCheck },
  neutral: { box: "border-subtle bg-neutral-50 text-secondary", icon: "text-muted", glyph: Info },
};

/** Inline notice (DESIGN.md §6.9). Replaces ad-hoc coloured boxes. */
export function Callout({
  tone = "info",
  title,
  icon,
  children,
  actions,
  className,
  role,
}: {
  tone?: CalloutTone;
  title?: ReactNode;
  icon?: LucideIcon;
  children?: ReactNode;
  actions?: ReactNode;
  className?: string;
  role?: "alert" | "status";
}) {
  const t = TONES[tone];
  return (
    <div role={role} className={clsx("flex gap-3 rounded-xl border px-4 py-3.5 text-sm shadow-xs", t.box, className)}>
      <Icon icon={icon ?? t.glyph} className={clsx("mt-0.5 shrink-0", t.icon)} />
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={clsx("break-words", title && "mt-0.5")}>{children}</div>}
        {actions && <div className="mt-2.5 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
