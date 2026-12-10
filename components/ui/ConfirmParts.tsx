// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { clsx } from "clsx";
import { Check, CircleAlert, ShieldAlert, TriangleAlert } from "lucide-react";
import { Icon } from "./Icon";

/** Expected confirmation word rendered as a key chip (DESIGN.md §6.7). */
export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={clsx("rounded border border-subtle bg-neutral-100 px-1.5 py-0.5 tabular-nums text-small font-medium text-primary", className)}>
      {children}
    </kbd>
  );
}

/** Lead paragraph with tone icon used inside confirmation dialogs. */
export function ConfirmLead({ tone = "danger", children }: { tone?: "danger" | "brand"; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span
        className={clsx(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
          tone === "danger" ? "bg-danger-50 text-danger-600" : "bg-brand-50 text-brand-600",
        )}
      >
        <Icon icon={tone === "danger" ? TriangleAlert : ShieldAlert} />
      </span>
      <div className="min-w-0 pt-1 text-sm text-secondary">{children}</div>
    </div>
  );
}

/** Mono confirmation input with a check mark once the expected value matches. */
export function ConfirmInput({ matched, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { matched: boolean }) {
  return (
    <span className={clsx("relative block", className)}>
      <input
        {...props}
        autoComplete="off"
        spellCheck={false}
        className={clsx("input pr-9 tabular-nums", matched && "border-success-600")}
      />
      {matched && <Icon icon={Check} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 animate-fade-in text-success-600" />}
    </span>
  );
}

export function ConfirmError({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-4 flex gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-red-700">
      <Icon icon={CircleAlert} className="mt-0.5 text-danger-600" />
      <span className="whitespace-pre-line">{children}</span>
    </p>
  );
}

export function ConfirmFooter({ children }: { children: ReactNode }) {
  return <div className="-mx-6 -mb-6 mt-6 flex flex-col-reverse gap-2 border-t border-subtle bg-neutral-50/75 px-6 py-4 sm:flex-row sm:justify-end">{children}</div>;
}
