// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Check, CircleAlert, Loader2 } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "./Icon";

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

/**
 * Einheitliche Autosave-Anzeige (DESIGN.md §7.2). Texte bleiben die bisher
 * verwendeten Formulierungen der jeweiligen Editoren.
 */
export function SaveState({
  status,
  savingLabel = "Speichert…",
  savedLabel = "Gespeichert",
  dirtyLabel = "Nicht gespeichert",
  error,
  onRetry,
  className,
}: {
  status: SaveStatus;
  savingLabel?: string;
  savedLabel?: string;
  dirtyLabel?: string;
  error?: string | null;
  onRetry?: () => void;
  className?: string;
}) {
  if (status === "idle") return null;
  return (
    <span aria-live="polite" className={clsx("inline-flex items-center gap-1.5 text-xs", className)}>
      {status === "saving" && (
        <>
          <Icon icon={Loader2} size={14} className="animate-spin text-muted" />
          <span className="text-muted">{savingLabel}</span>
        </>
      )}
      {status === "saved" && (
        <span className="inline-flex animate-fade-in items-center gap-1 text-success-700">
          <Icon icon={Check} size={14} />
          {savedLabel}
        </span>
      )}
      {status === "dirty" && (
        <>
          <span className="h-2 w-2 rounded-full bg-warning-600" aria-hidden />
          <span className="text-muted">{dirtyLabel}</span>
        </>
      )}
      {status === "error" && (
        <span className="inline-flex items-center gap-1 text-red-700">
          <Icon icon={CircleAlert} size={14} />
          {error || "Speichern fehlgeschlagen"}
          {onRetry && (
            <button type="button" onClick={onRetry} className="ml-1 font-medium text-link underline-offset-2 hover:underline">
              Erneut versuchen
            </button>
          )}
        </span>
      )}
    </span>
  );
}
