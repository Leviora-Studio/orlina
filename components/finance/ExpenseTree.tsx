// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { formatCents } from "@/lib/money";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Landmark } from "lucide-react";

type Leaf = {
  id: number;
  haushaltstitel: string;
  title: string;
  planned: number | null;
  spent: number;
};
export type ExpenseRow = Leaf & { children: Leaf[] };

function amount(v: number | null) {
  return v != null ? formatCents(v) : "—";
}

/** Rest grün (noch Budget übrig), rot (überzogen), neutral (0/unbekannt). */
function restClass(rest: number | null): string {
  if (rest == null || rest === 0) return "text-secondary";
  return rest > 0 ? "text-success-700" : "text-danger-700";
}

const num = "whitespace-nowrap px-4 py-2.5 text-right tabular-nums";

/** Betragsspalten (Geplant / Ausgegeben / Rest) plus Auslastung (DESIGN.md §8.9). */
function Amounts({
  planned,
  spent,
  strong,
}: {
  planned: number | null;
  spent: number;
  strong?: boolean;
}) {
  const rest = planned != null ? planned - spent : null;
  return (
    <>
      <td className={`${num} ${strong ? "font-semibold text-primary" : "text-secondary"}`}>{amount(planned)}</td>
      <td className={`${num} ${strong ? "font-semibold text-primary" : "text-primary"}`}>{formatCents(spent)}</td>
      <td className={`${num} font-medium ${restClass(rest)}`}>{amount(rest)}</td>
      <td className="hidden w-40 px-4 py-2.5 md:table-cell">
        {planned != null && planned > 0 ? (
          <div className="flex items-center gap-2">
            <ProgressBar value={spent} max={planned} className="flex-1" label="Auslastung" />
            <span className="w-10 text-right text-xs tabular-nums text-muted">{Math.round((spent / planned) * 100)} %</span>
          </div>
        ) : null}
      </td>
    </>
  );
}

function TitleCell({ code, title, indent }: { code: string; title: string; indent?: boolean }) {
  return (
    <td className={`px-4 py-2.5 ${indent ? "pl-10" : ""}`}>
      <span className="flex min-w-0 items-baseline gap-2">
        {code && <span className="shrink-0 tabular-nums text-small text-muted">{code}</span>}
        <span className="min-w-0 break-words">{title || "(ohne Bezeichnung)"}</span>
      </span>
    </td>
  );
}

export function ExpenseTree({
  rows,
  unmatched,
  spentTotal: matchedTotal,
}: {
  rows: ExpenseRow[];
  unmatched: { title: string; spent: number }[];
  spentTotal: number;
}) {
  const plannedTotal = rows.reduce((s, r) => s + (r.planned ?? 0), 0);
  // matchedTotal ist bereits dedupliziert (jeder Haushaltstitel einmal) — NICHT
  // erneut die Zeilen aufsummieren, sonst doppelte Zählung bei gleichem Titel.
  const spentTotal = matchedTotal + unmatched.reduce((s, u) => s + u.spent, 0);

  if (rows.length === 0 && unmatched.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={Landmark} title="Noch kein Haushaltsplan angelegt" description="Ausgaben werden den Haushaltstiteln zugeordnet, sobald ein Haushaltsplan in den Einstellungen angelegt ist." />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Budget-Leiste: Plan, Ausgaben, Rest und Gesamtauslastung */}
      <div className="card overflow-hidden">
        <div className="grid divide-y divide-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.05em] text-muted">Geplant</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-primary">{formatCents(plannedTotal)}</div>
          </div>
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.05em] text-muted">Ausgegeben</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-primary">{formatCents(spentTotal)}</div>
          </div>
          <div className="px-5 py-4">
            <div className="text-xs font-semibold uppercase tracking-[0.05em] text-muted">Rest</div>
            <div className={`mt-1 text-2xl font-bold tabular-nums ${restClass(plannedTotal - spentTotal)}`}>{formatCents(plannedTotal - spentTotal)}</div>
          </div>
        </div>
        {plannedTotal > 0 && (
          <div className="flex items-center gap-3 border-t border-subtle bg-surface-hover px-5 py-3">
            <ProgressBar value={spentTotal} max={plannedTotal} className="flex-1" label="Gesamtauslastung" />
            <span className="text-small font-semibold tabular-nums text-primary">{Math.round((spentTotal / plannedTotal) * 100)} %</span>
          </div>
        )}
      </div>

      {/* Mobil: horizontal scrollbar mit Mindestbreite. */}
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <thead className="border-b border-default bg-sunken/60 text-xs font-medium text-secondary">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Haushaltstitel / Bezeichnung</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Geplant</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Ausgegeben</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Rest</th>
              <th scope="col" className="hidden px-4 py-2.5 text-left font-medium md:table-cell">Auslastung</th>
            </tr>
          </thead>
          {rows.map((r) => (
            <tbody key={r.id} className="border-b border-subtle">
              <tr className="bg-neutral-25 font-semibold text-primary">
                <TitleCell code={r.haushaltstitel} title={r.title} />
                <Amounts planned={r.planned} spent={r.spent} strong />
              </tr>
              {r.children.map((c) => (
                <tr key={c.id} className="border-t border-subtle text-secondary transition-colors duration-fast hover:bg-surface-hover">
                  <TitleCell code={c.haushaltstitel} title={c.title} indent />
                  <Amounts planned={c.planned} spent={c.spent} />
                </tr>
              ))}
            </tbody>
          ))}

          {/* Ausgaben ohne Plan-Zuordnung */}
          {unmatched.length > 0 && (
            <tbody className="border-b border-subtle">
              <tr className="bg-warning-50/60">
                <td colSpan={5} className="px-4 py-2 text-xs font-medium text-warning-800">Ohne Plan-Zuordnung</td>
              </tr>
              {unmatched.map((u) => (
                <tr key={u.title} className="border-t border-subtle text-secondary">
                  <TitleCell code="" title={u.title} indent />
                  <Amounts planned={null} spent={u.spent} />
                </tr>
              ))}
            </tbody>
          )}

          {/* Summe */}
          <tfoot>
            <tr className="border-t border-default bg-sunken/45 font-semibold text-primary">
              <td className="px-4 py-3">Summe</td>
              <td className={num}>{formatCents(plannedTotal)}</td>
              <td className={num}>{formatCents(spentTotal)}</td>
              <td className={`${num} ${restClass(plannedTotal - spentTotal)}`}>{formatCents(plannedTotal - spentTotal)}</td>
              <td className="hidden md:table-cell" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
