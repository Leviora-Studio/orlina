// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useRef, useState } from "react";
import { clsx } from "clsx";
import { Modal } from "@/components/Modal";
import { ConfirmFooter, ConfirmLead } from "@/components/ui/ConfirmParts";
import { checkBudgetPlanAction } from "@/app/intern/card/[id]/budget-plan-actions";
import type { BudgetPlanWarning } from "@/lib/budget-plan-warnings";
import { formatCents } from "@/lib/money";

/**
 * Prüft vor dem Speichern, ob die Einplanung einen Haushaltstitel überplant oder
 * überbucht. Gibt es Hinweise, öffnet sich der Dialog; „Trotzdem einplanen“ führt
 * das Speichern normal aus. Schlägt die Prüfung fehl, wird ohne Hinweis gespeichert.
 */
export function useBudgetPlanWarnings(cardId: number) {
  const [warnings, setWarnings] = useState<BudgetPlanWarning[]>([]);
  const [checking, setChecking] = useState(false);
  const pending = useRef<(() => void) | null>(null);
  async function guard(input: unknown, explicitItems: boolean, proceed: () => void) {
    setChecking(true);
    let found: BudgetPlanWarning[] = [];
    try { found = (await checkBudgetPlanAction(cardId, input, { explicitItems })).warnings; } catch { found = []; }
    finally { setChecking(false); }
    if (!found.length) { proceed(); return; }
    pending.current = proceed;
    setWarnings(found);
  }
  const dialog = <BudgetPlanWarningDialog warnings={warnings}
    onClose={() => { pending.current = null; setWarnings([]); }}
    onConfirm={() => { const proceed = pending.current; pending.current = null; setWarnings([]); proceed?.(); }} />;
  return { guard, checking, dialog };
}

const LEVELS = {
  overbooked: { label: "Überbuchung", box: "border-danger-200 bg-danger-50", tag: "text-red-700", text: "Die bereits gebuchten Ausgaben zusammen mit dieser Einplanung übersteigen den Ansatz." },
  overplanned: { label: "Überplanung", box: "border-warning-200 bg-warning-50", tag: "text-warning-800", text: "Die bisherigen Einplanungen und Buchungen zusammen mit dieser Einplanung übersteigen den Ansatz." },
  reserve: { label: "Restbetrag unterschritten", box: "border-brand-200 bg-brand-50", tag: "text-brand-700", text: "Der Ansatz wird eingehalten, aber die Live-Ausgaben greifen den Restbetrag an, der zum Jahresende übrig bleiben soll." },
} as const;

function amounts(warning: BudgetPlanWarning) {
  if (warning.planned == null) return null;
  const over = (value: number | null) => value != null && value > warning.planned! ? ` (${formatCents(value - warning.planned!)} darüber)` : "";
  const free = warning.reserve != null && warning.liveAfter != null ? warning.planned - warning.liveAfter - warning.reserve : null;
  return <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_1fr]">
    <dt className="text-muted">Ansatz</dt><dd className="tabular-nums text-primary">{formatCents(warning.planned)}</dd>
    <dt className="text-muted">Gebucht + diese Einplanung</dt><dd className={clsx("tabular-nums", warning.level === "overbooked" ? "font-semibold text-red-700" : "text-primary")}>{formatCents(warning.bookedAfter ?? 0)}{over(warning.bookedAfter)}</dd>
    <dt className="text-muted">Live-Ausgaben danach</dt><dd className={clsx("tabular-nums", warning.level === "overplanned" ? "font-semibold text-warning-800" : "text-primary")}>{formatCents(warning.liveAfter ?? 0)}{over(warning.liveAfter)}</dd>
    {warning.reserve != null && <>
      <dt className="text-muted">Restbetrag zum Jahresende</dt><dd className="tabular-nums text-primary">{formatCents(warning.reserve)}</dd>
      <dt className="text-muted">Frei verfügbar danach</dt><dd className={clsx("tabular-nums", free != null && free < 0 ? "font-semibold text-red-700" : "text-primary")}>{formatCents(free ?? 0)}</dd>
    </>}
  </dl>;
}

export function BudgetPlanWarningDialog({ warnings, onConfirm, onClose }: { warnings: BudgetPlanWarning[]; onConfirm: () => void; onClose: () => void }) {
  const levels = new Set(warnings.map((warning) => warning.level));
  const lead = levels.has("overbooked")
    ? "Mit dieser Einplanung würde mindestens ein Haushaltstitel schon auf Grundlage der bereits verbindlichen Buchungen überschritten."
    : levels.has("overplanned")
      ? "Mit dieser Einplanung würden die Live-Ausgaben (Buchungen und alle offenen Einplanungen) mindestens einen Haushaltstitel überschreiten."
      : "Mit dieser Einplanung bliebe bei mindestens einem Haushaltstitel weniger übrig als der festgelegte Restbetrag zum Jahresende.";
  return <Modal portal manageFocus open={warnings.length > 0} title="Möchtest du das sicher einplanen?" onClose={onClose}>
    <ConfirmLead tone={levels.has("overbooked") || levels.has("overplanned") ? "danger" : "brand"}><p>{lead}</p></ConfirmLead>
    <ul className="mt-4 space-y-3">
      {warnings.map((warning, index) => { const level = LEVELS[warning.level]; return <li key={index} className={clsx("rounded-lg border p-3 text-sm", level.box)}>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className={clsx("text-xs font-semibold uppercase tracking-wide", level.tag)}>{level.label}</span>
          <span className="font-medium text-primary">Haushaltstitel {warning.budgetTitle}{warning.titleName ? ` – ${warning.titleName}` : ""}</span>
          <span className="text-xs text-muted">Konto {warning.accountName}</span>
        </p>
        <p className="mt-1 text-secondary">{level.text}</p>
        {amounts(warning)}
      </li>; })}
    </ul>
    {warnings.some((warning) => warning.planned == null) && <p className="mt-3 text-xs text-muted">Beträge sind nur mit Lesezugriff auf die Finanzübersicht sichtbar.</p>}
    <ConfirmFooter><button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button><button type="button" className={levels.has("overbooked") || levels.has("overplanned") ? "btn-danger" : "btn-primary"} onClick={onConfirm}>Trotzdem einplanen</button></ConfirmFooter>
  </Modal>;
}
