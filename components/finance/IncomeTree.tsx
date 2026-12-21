// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { HandCoins } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { Badge } from "@/components/ui/Badge";
import { formatCents } from "@/lib/money";
import { davonLabel } from "@/lib/finance-plan";
import type { IncomeView } from "@/lib/finance-data";

const num = "whitespace-nowrap px-4 py-2.5 text-right tabular-nums";
const amount = (value: number | null) => value == null ? "—" : formatCents(value);

/**
 * Einnahmen einer Finanzübersicht: Ansatz je Einnahmetitel gegenüber den im Kassenbuch
 * gebuchten Einnahmen, dazu Anfangsbestand und Kontostand. Einnahmen werden nicht
 * eingeplant, deshalb gibt es keine getrennte Live- und tatsächliche Sicht.
 */
export function IncomeTree({ income }: { income: IncomeView | null }) {
  if (!income) return <div className="card"><EmptyState icon={HandCoins} title="Keine Einnahmen verfügbar" description="Einnahmen werden im Kassenbuch gebucht. Für diese Finanzübersicht ist kein Kassenbuch verknüpft oder lesbar." /></div>;
  const { view } = income;
  const planned = view.rows.reduce((sum, row) => sum + (row.planned ?? 0), 0);
  const unmatched = view.unmatched.reduce((sum, row) => sum + row.spent, 0);
  const received = view.spentTotal + unmatched;
  // Noch offen: positiv = es fehlt noch Geld gegenüber dem Ansatz, negativ = Mehreinnahme.
  const openClass = (open: number | null) => open == null || open === 0 ? "text-secondary" : open > 0 ? "text-warning-700" : "text-success-700";
  const stats = [
    { label: "Anfangsbestand", value: income.openingBalance == null ? "Nicht festgelegt" : formatCents(income.openingBalance), hint: "Übertrag aus dem Vorjahr, keine Buchung", tone: income.openingBalance == null ? "text-muted" : "text-primary" },
    { label: "Einnahmen gebucht", value: `+ ${formatCents(income.bookedTotal)}`, hint: "Im Kassenbuch gebuchte Einnahmen", tone: "text-success-700" },
    { label: "Kontostand", value: formatCents(income.balance), hint: "Anfangsbestand + Einnahmen − tatsächliche Ausgaben", tone: income.balance < 0 ? "text-danger-700" : "text-primary" },
    { label: "Voraussichtlicher Kontostand", value: formatCents(income.forecastBalance), hint: "Nach allen offenen Einplanungen (Live-Ausgaben)", tone: income.forecastBalance < 0 ? "text-danger-700" : "text-primary" },
  ];
  return <div className="space-y-5">
    <dl className="card grid gap-px overflow-hidden bg-subtle sm:grid-cols-2 lg:grid-cols-4">
      {stats.map(stat => <div key={stat.label} className="bg-surface px-4 py-3"><dt className="text-xs font-medium text-muted">{stat.label}</dt><dd className={`mt-0.5 text-lg font-semibold tabular-nums ${stat.tone}`}>{stat.value}</dd><dd className="text-xs text-muted">{stat.hint}</dd></div>)}
    </dl>
    <section className="card min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3"><h3 className="text-base font-semibold text-success-700">Einnahmen</h3><span className="font-semibold tabular-nums text-primary">{formatCents(received)} von {formatCents(planned)}</span></div>
      {view.rows.length === 0 && view.unmatched.length === 0 ? <p className="border-t border-subtle px-4 py-4 text-small text-muted">Der Haushaltsplan enthält noch keine Einnahmetitel, und es sind keine Einnahmen gebucht.</p> : <div className="overflow-x-auto border-t border-subtle">
        <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
          <thead className="border-b border-default bg-sunken/60 text-xs font-medium text-secondary"><tr>
            <th scope="col" className="px-4 py-2.5 font-medium">Einnahmetitel / Bezeichnung</th>
            <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 text-right font-medium">Geplant</th>
            <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 text-right font-medium">Eingegangen</th>
            <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 text-right font-medium">Noch offen</th>
          </tr></thead>
          {view.rows.map(top => {
            const open = top.planned == null ? null : top.planned - top.spent;
            const carriesOpening = income.openingBalance != null && income.openingBalanceTitle === top.haushaltstitel;
            return <tbody key={top.id} className="border-b border-subtle last:border-b-0">
              <tr className="bg-neutral-25 font-semibold text-primary">
                <td className="px-4 py-2.5"><span className="flex min-w-0 flex-wrap items-baseline gap-2">{top.haushaltstitel && <span className="shrink-0 tabular-nums text-small font-medium text-muted">{top.haushaltstitel}</span>}<span className="min-w-0 break-words">{top.title || "(ohne Bezeichnung)"}</span>{carriesOpening && <Badge tone="neutral">einschließlich Anfangsbestand {formatCents(income.openingBalance)}</Badge>}</span></td>
                <td className={num}>{amount(top.planned)}</td>
                <td className={`${num} text-success-700`}>{formatCents(top.spent)}</td>
                <td className={`${num} font-medium ${openClass(open)}`}>{open == null ? "—" : open < 0 ? `+ ${formatCents(-open)} mehr` : formatCents(open)}</td>
              </tr>
              {top.children.map(child => <tr key={child.id} className="border-t border-subtle text-secondary">
                <td className="py-2.5 pl-10 pr-4"><span className="block min-w-0 break-words">{davonLabel(child.title)}</span>{child.haushaltstitel && <span className="block text-xs tabular-nums text-muted">bisherige Titelnummer {child.haushaltstitel}</span>}</td>
                <td className={num}>{amount(child.planned)}</td>
                <td className={num}>{child.ownSpending ? formatCents(child.spent) : ""}</td>
                <td className={num} />
              </tr>)}
            </tbody>;
          })}
          {view.unmatched.length > 0 && <tbody className="border-b border-subtle last:border-b-0">{view.unmatched.map(row => <tr key={row.title} className="text-primary">
            <td className="px-4 py-2.5"><span className="flex min-w-0 flex-wrap items-baseline gap-2"><span className="shrink-0 tabular-nums text-small font-medium text-muted">{row.title}</span><span className="text-danger-700">Kein Einnahmetitel im Haushaltsplan</span></span></td>
            <td className={num}>—</td><td className={`${num} text-success-700`}>{formatCents(row.spent)}</td><td className={num}>—</td>
          </tr>)}</tbody>}
        </table>
      </div>}
    </section>
    <p className="text-small text-muted">Einnahmen werden im Kassenbuch gebucht, sobald sie auf dem Konto eingegangen sind. Sie werden nicht eingeplant; „Eingegangen“ ist deshalb immer der gebuchte Stand. Der Überschuss des Vorjahres ist keine Buchung, sondern der Anfangsbestand des Kassenbuchs.</p>
  </div>;
}
