// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { formatCents } from "@/lib/money";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { EmptyState } from "@/components/ui/EmptyState";
import { Callout } from "@/components/ui/Callout";
import { Badge } from "@/components/ui/Badge";
import { Landmark, TriangleAlert } from "lucide-react";

import { davonLabel, freeAmount, planTitleLabel, reserveShortfall, summarizeExpenses, type ExpenseRow } from "@/lib/finance-plan";

function amount(v: number | null) {
  return v != null ? formatCents(v) : "—";
}

/** Rest grün (noch Budget übrig), rot (überzogen), neutral (0/unbekannt). */
function restClass(rest: number | null): string {
  if (rest == null || rest === 0) return "text-secondary";
  return rest > 0 ? "text-success-700" : "text-danger-700";
}

const num = "whitespace-nowrap px-4 py-2.5 text-right tabular-nums";

/**
 * Betragsspalten (Geplant / Ausgegeben / Rest, bei festgelegten Restbeträgen
 * zusätzlich Restbetrag (Ziel) / Frei verfügbar) plus Auslastung (DESIGN.md §8.9).
 */
function Amounts({
  planned,
  spent,
  strong,
  reserveColumns,
  reserve = null,
  showFree = false,
}: {
  planned: number | null;
  /** null = keine eigenen Ausgaben (davon-Position ohne Titelnummer). */
  spent: number | null;
  strong?: boolean;
  /** Spalten „Restbetrag (Ziel)“ und „Frei verfügbar“ anzeigen. */
  reserveColumns: boolean;
  reserve?: number | null;
  /** Nur Haushaltstitel haben einen frei verfügbaren Betrag. */
  showFree?: boolean;
}) {
  const rest = planned != null && spent != null ? planned - spent : null;
  const free = showFree && spent != null ? freeAmount(planned, spent, reserve) : null;
  const atRisk = showFree && spent != null && reserveShortfall({ planned, spent, reserve }) > 0;
  return (
    <>
      <td className={`${num} ${strong ? "font-semibold text-primary" : "text-secondary"}`}>{amount(planned)}</td>
      <td className={`${num} ${strong ? "font-semibold text-primary" : spent == null ? "text-muted" : "text-primary"}`}>{amount(spent)}</td>
      <td className={`${num} font-medium ${spent == null ? "text-muted" : restClass(rest)}`}>{amount(rest)}</td>
      {reserveColumns && (
        <>
          <td className={`${num} ${reserve == null ? "text-muted" : "text-primary"}`}>{reserve == null ? (showFree ? "—" : "") : formatCents(reserve)}</td>
          <td className={`${num} font-medium ${free == null ? "text-muted" : restClass(free)}`}>
            {free == null ? (showFree ? "—" : "") : (
              <span className="inline-flex items-center justify-end gap-1">
                {atRisk && <TriangleAlert size={14} aria-hidden className="shrink-0" />}
                {formatCents(free)}
              </span>
            )}
          </td>
        </>
      )}
      <td className="hidden w-40 px-4 py-2.5 md:table-cell">
        {planned != null && planned > 0 && spent != null ? (
          <div className="flex items-center gap-2">
            <ProgressBar value={spent} max={planned} className="flex-1" label="Auslastung" />
            <span className="w-10 text-right text-xs tabular-nums text-muted">{Math.round((spent / planned) * 100)} %</span>
          </div>
        ) : null}
      </td>
    </>
  );
}

function TitleCell({ code, title, indent, warning }: { code: string; title: string; indent?: boolean; warning?: boolean }) {
  return (
    <td className={`px-4 py-2.5 ${indent ? "pl-10" : ""}`}>
      <span className="flex min-w-0 items-baseline gap-2">
        {code && <span className="shrink-0 tabular-nums text-small text-muted">{code}</span>}
        <span className="min-w-0 break-words">{title || "(ohne Bezeichnung)"}</span>
      </span>
      {warning && <Badge tone="danger" icon={TriangleAlert} className="mt-1">Restbetrag unterschritten</Badge>}
    </td>
  );
}

/** davon-Position: eingerückt, ohne eigene Titelnummer; Altnummer nur als Hinweis. */
function DavonCell({ title, legacyCode }: { title: string; legacyCode: string }) {
  return (
    <td className="py-2.5 pl-10 pr-4">
      <span className="block min-w-0 break-words">{davonLabel(title)}</span>
      {legacyCode && <span className="block text-xs tabular-nums text-muted">bisherige Titelnummer {legacyCode}</span>}
    </td>
  );
}

function Kpi({ label, value, className = "text-primary", hint }: { label: string; value: number; className?: string; hint?: string }) {
  return (
    <div className="px-5 py-4">
      <div className="text-xs font-semibold uppercase tracking-[0.05em] text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${className}`}>{formatCents(value)}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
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
  // spentTotal ist bereits dedupliziert (jeder Haushaltstitel einmal) — NICHT
  // erneut die Zeilen aufsummieren, sonst doppelte Zählung bei gleichem Titel.
  const summary = summarizeExpenses({ rows, unmatched, spentTotal: matchedTotal });
  const { plannedTotal, spentTotal, restTotal, reserveTotal, freeTotal, hasReserve, atRisk } = summary;
  const columnCount = hasReserve ? 7 : 5;

  if (rows.length === 0 && unmatched.length === 0) {
    return (
      <div className="card">
        <EmptyState icon={Landmark} title="Noch kein Haushaltsplan angelegt" description="Ausgaben werden den Haushaltstiteln zugeordnet, sobald ein Haushaltsplan in den Einstellungen angelegt ist." />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Budget-Leiste: Plan, Ausgaben, Rest, ggf. Restbetrag zum Jahresende, Gesamtauslastung */}
      <div className="card overflow-hidden">
        <div className="grid divide-y divide-subtle sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Kpi label="Geplant" value={plannedTotal} />
          <Kpi label="Ausgegeben" value={spentTotal} />
          <Kpi label="Rest" value={restTotal} className={restClass(restTotal)} />
        </div>
        {hasReserve && (
          <div className="grid divide-y divide-subtle border-t border-subtle sm:grid-cols-2 sm:divide-x sm:divide-y-0">
            <Kpi label="Restbetrag zum Jahresende (Ziel)" value={reserveTotal} hint="Soll am Jahresende übrig bleiben" />
            <Kpi label="Frei verfügbar" value={freeTotal} className={restClass(freeTotal)} hint="Rest abzüglich Restbetrag zum Jahresende" />
          </div>
        )}
        {plannedTotal > 0 && (
          <div className="flex items-center gap-3 border-t border-subtle bg-surface-hover px-5 py-3">
            <ProgressBar value={spentTotal} max={plannedTotal} className="flex-1" label="Gesamtauslastung" />
            <span className="text-small font-semibold tabular-nums text-primary">{Math.round((spentTotal / plannedTotal) * 100)} %</span>
          </div>
        )}
      </div>

      {atRisk.length > 0 && (
        <Callout tone="danger" role="status" title="Restbetrag zum Jahresende unterschritten">
          <ul className="space-y-0.5">
            {atRisk.map((w) => (
              <li key={w.id}>
                {planTitleLabel(w)}: Ziel {formatCents(w.reserve)}, es fehlen <span className="font-semibold tabular-nums">{formatCents(w.shortfall)}</span>.
              </li>
            ))}
          </ul>
        </Callout>
      )}

      {/* Mobil: horizontal scrollbar mit Mindestbreite. */}
      <div className="card overflow-x-auto">
        <table className={`w-full ${hasReserve ? "min-w-[48rem]" : "min-w-[34rem]"} border-collapse text-sm`}>
          <thead className="border-b border-default bg-sunken/60 text-xs font-medium text-secondary">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-left font-medium">Haushaltstitel / Bezeichnung</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Geplant</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Ausgegeben</th>
              <th scope="col" className="px-4 py-2.5 text-right font-medium">Rest</th>
              {hasReserve && <th scope="col" className="px-4 py-2.5 text-right font-medium">Restbetrag (Ziel)</th>}
              {hasReserve && <th scope="col" className="px-4 py-2.5 text-right font-medium">Frei verfügbar</th>}
              <th scope="col" className="hidden px-4 py-2.5 text-left font-medium md:table-cell">Auslastung</th>
            </tr>
          </thead>
          {rows.map((r) => (
            <tbody key={r.id} className="border-b border-subtle">
              <tr className="bg-neutral-25 font-semibold text-primary">
                <TitleCell code={r.haushaltstitel} title={r.title} warning={reserveShortfall(r) > 0} />
                <Amounts planned={r.planned} spent={r.spent} strong reserveColumns={hasReserve} reserve={r.reserve} showFree />
              </tr>
              {r.children.map((c) => (
                <tr key={c.id} className="border-t border-subtle text-secondary transition-colors duration-fast hover:bg-surface-hover">
                  <DavonCell title={c.title} legacyCode={c.haushaltstitel} />
                  <Amounts planned={c.planned} spent={c.ownSpending ? c.spent : null} reserveColumns={hasReserve} />
                </tr>
              ))}
            </tbody>
          ))}

          {/* Ausgaben ohne Plan-Zuordnung */}
          {unmatched.length > 0 && (
            <tbody className="border-b border-subtle">
              <tr className="bg-warning-50/60">
                <td colSpan={columnCount} className="px-4 py-2 text-xs font-medium text-warning-800">Ohne Plan-Zuordnung</td>
              </tr>
              {unmatched.map((u) => (
                <tr key={u.title} className="border-t border-subtle text-secondary">
                  <TitleCell code="" title={u.title} indent />
                  <Amounts planned={null} spent={u.spent} reserveColumns={hasReserve} />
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
              <td className={`${num} ${restClass(restTotal)}`}>{formatCents(restTotal)}</td>
              {hasReserve && <td className={num}>{formatCents(reserveTotal)}</td>}
              {hasReserve && <td className={`${num} ${restClass(freeTotal)}`}>{formatCents(freeTotal)}</td>}
              <td className="hidden md:table-cell" />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
