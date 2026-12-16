// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Fragment, type ReactNode } from "react";
import { clsx } from "clsx";
import { Check } from "lucide-react";
import { Icon } from "./Icon";

export type Step = { label: string; detail?: ReactNode; done?: boolean };

/**
 * Progress stepper (DESIGN.md §6.14). `current` is the index of the active
 * step; steps before it are done. A step may set `done` explicitly when it can
 * be completed independently of the order (e.g. after the active step).
 * Horizontal from `sm`, vertical below.
 */
export function Stepper({ steps, current, label, tone = "brand" }: { steps: Step[]; current: number; label: string; tone?: "brand" | "danger" }) {
  const fill = tone === "danger" ? "bg-danger-600" : "bg-brand-600";
  const ring = tone === "danger" ? "ring-danger-600 text-danger-700" : "ring-brand-600 text-brand-700";
  const shown = Math.min(current, steps.length - 1);
  const isDone = (step: Step, index: number) => step.done ?? index < current;
  return (
    <>
    {/* Mobil: kompakte Fortschrittszeile statt langer senkrechter Liste. */}
    <div className="sm:hidden" aria-hidden>
      <div className="flex items-baseline justify-between gap-3 text-small">
        <span className="font-medium text-primary">{current >= steps.length ? "Abgeschlossen" : steps[shown].label}</span>
        <span className="tabular-nums text-muted">Schritt {Math.min(current + 1, steps.length)} von {steps.length}</span>
      </div>
      <div className="mt-2 flex gap-1">
        {steps.map((step, index) => (
          <span key={`${step.label}-${index}`} className={clsx("h-1.5 flex-1 rounded-full", isDone(step, index) ? fill : index === current ? (tone === "danger" ? "bg-danger-200" : "bg-brand-200") : "bg-neutral-150")} />
        ))}
      </div>
    </div>
    <ol aria-label={label} className="hidden sm:flex sm:flex-row sm:items-start sm:gap-0">
      {steps.map((step, index) => {
        const done = isDone(step, index);
        const active = index === current && !done;
        return (
          <Fragment key={`${step.label}-${index}`}>
            <li className="flex items-start gap-3 sm:min-w-0 sm:flex-1 sm:flex-col sm:items-center sm:gap-2 sm:text-center" aria-current={active ? "step" : undefined}>
              <span
                className={clsx(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums",
                  done ? `${fill} text-white` : active ? `bg-surface ring-2 ${ring}` : "bg-neutral-100 text-muted",
                )}
              >
                {done ? <Icon icon={Check} size={14} /> : index + 1}
              </span>
              <span className="min-w-0 sm:px-1">
                <span className={clsx("block text-small font-medium", done || active ? "text-primary" : "text-muted")}>{step.label}</span>
                {step.detail && <span className="mt-0.5 block text-xs text-muted">{step.detail}</span>}
              </span>
            </li>
            {index < steps.length - 1 && (
              <li aria-hidden className={clsx("ml-3 h-4 w-0.5 rounded-full sm:ml-0 sm:mt-3 sm:h-0.5 sm:w-auto sm:min-w-4 sm:flex-1", done && isDone(steps[index + 1], index + 1) ? fill : "bg-neutral-200")} />
            )}
          </Fragment>
        );
      })}
    </ol>
    </>
  );
}
