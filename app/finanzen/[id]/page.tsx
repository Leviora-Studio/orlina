// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { ClosedNotice } from "@/components/ui/ClosedNotice";
import { isAccountYearArchived } from "@/lib/archive-access";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { FileStack, Landmark, Pencil, Settings, TriangleAlert } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import type { ReactNode } from "react";
import Link from "next/link";
import {
  requireFinanceAccess,
  canManageFinanceBoard,
  canEditFinanceBoard,
} from "@/lib/finance";
import { loadFinanceData, type PlanItem } from "@/lib/finance-data";
import { formatCents } from "@/lib/money";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { ExpenseTree } from "@/components/finance/ExpenseTree";
import { buildFinanceTable } from "@/lib/finance-export";
import { exportColumns } from "@/lib/export-selection";
import { ExportButtons } from "@/components/finance/ExportButtons";
import { AntraegeTable } from "@/components/finance/AntraegeTable";

export default async function FinanceBoardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const fbId = Number(id);
  const { user, fb } = await requireFinanceAccess(fbId);
  const canEdit = await canEditFinanceBoard(user, fb);
  const manage = (await canManageFinanceBoard(user, fb));

  const financeData = await loadFinanceData(fb);
  const columnsFor = (view:string) => exportColumns(buildFinanceTable(view,financeData));
  const {
    accountModel,
    accountNames,
    expenseAccountNames,
    expenseAccountsOverridden,
    accessibleCount,
    inaccessible,
    incomeTops,
    expenseTops,
    childrenOf,
    cardRows,
    live,
    actual,
  } = financeData;

  // Hinweis in den Ausgaben-Tabs, wenn ein abweichender Konten-Override gilt.
  const expenseNote = expenseAccountsOverridden ? (
    <p className="rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-small text-brand-900">
      Berechnet nur aus {expenseAccountNames.length > 1 ? "Konten" : "Konto"}:{" "}
      {expenseAccountNames.join(", ")} (eingeschränkt in den Einstellungen).
    </p>
  ) : null;
  const hasPlan = incomeTops.length + expenseTops.length > 0;

  // View 1: Haushaltsplan (read-only) — Einnahmen und Ausgaben klar getrennt,
  // als Tabelle im selben Kartenstil wie die Ausgaben-Ansichten.
  const planTopRows = (top: PlanItem) => {
    const kids = childrenOf(top.id);
    const childSum = kids.reduce((s, k) => s + (k.plannedAmount ?? 0), 0);
    const mismatch =
      kids.length > 0 &&
      top.plannedAmount != null &&
      childSum !== top.plannedAmount;
    return (
      <tbody key={top.id} className="border-b border-subtle last:border-b-0">
        <tr className="bg-neutral-25 font-semibold text-primary">
          <td className="px-4 py-2.5">
            <span className="flex min-w-0 items-baseline gap-2">
              {top.haushaltstitel && <span className="shrink-0 tabular-nums text-small font-medium text-muted">{top.haushaltstitel}</span>}
              <span className="min-w-0 break-words">{top.title || "(ohne Bezeichnung)"}</span>
            </span>
          </td>
          <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatCents(top.plannedAmount)}</td>
        </tr>
        {mismatch && (
          <tr className="border-t border-warning-200 bg-warning-50">
            <td colSpan={2} className="px-4 py-2 text-small text-warning-800">
              <Icon icon={TriangleAlert} size={14} className="mr-1 inline align-[-2px]" />Summe der Unterpunkte ({formatCents(childSum)}) weicht ab.
            </td>
          </tr>
        )}
        {kids.map((k) => (
          <tr key={k.id} className="border-t border-subtle text-secondary transition-colors duration-fast hover:bg-surface-hover">
            <td className="py-2.5 pl-10 pr-4">
              <span className="flex min-w-0 items-baseline gap-2">
                {k.haushaltstitel && <span className="shrink-0 tabular-nums text-small text-muted">{k.haushaltstitel}</span>}
                <span className="min-w-0 break-words">{k.title || "(ohne Bezeichnung)"}</span>
              </span>
            </td>
            <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">{formatCents(k.plannedAmount)}</td>
          </tr>
        ))}
      </tbody>
    );
  };

  const planGroup = (
    label: string,
    groupTops: PlanItem[],
    labelClass: string,
  ) => {
    const sum = groupTops.reduce((s, t) => s + (t.plannedAmount ?? 0), 0);
    return (
      <section className="card min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <h3 className={`text-base font-semibold ${labelClass}`}>{label}</h3>
          <span className="font-semibold tabular-nums text-primary">{formatCents(sum)}</span>
        </div>
        {groupTops.length === 0 ? (
          <p className="border-t border-subtle px-4 py-4 text-small text-muted">Keine Positionen.</p>
        ) : (
          <div className="overflow-x-auto border-t border-subtle">
            <table className="w-full min-w-[28rem] border-collapse text-left text-sm">
              <thead className="border-b border-default bg-sunken/60 text-xs font-medium text-secondary">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">Haushaltstitel / Bezeichnung</th>
                  <th scope="col" className="w-px whitespace-nowrap px-4 py-2.5 text-right font-medium">Geplant</th>
                </tr>
              </thead>
              {groupTops.map(planTopRows)}
            </table>
          </div>
        )}
      </section>
    );
  };

  const planView = !hasPlan ? (
    <div className="card">
      <EmptyState icon={Landmark} title="Noch kein Haushaltsplan angelegt" description={canEdit ? "Der Haushaltsplan wird in den Einstellungen oder über „Haushaltsplan bearbeiten“ gepflegt." : "Sobald ein Haushaltsplan angelegt ist, erscheinen hier Einnahmen und Ausgaben."} />
    </div>
  ) : (
    <div className="space-y-5">
      {planGroup("Einnahmen", incomeTops, "text-success-700")}
      {planGroup("Ausgaben", expenseTops, "text-primary")}
    </div>
  );

  /** Werkzeugleiste je Tab: links optionaler Hinweis, rechts Export (36 px wie alle Controls). */
  const tabToolbar = (view: string, note?: ReactNode) => (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1">{note}</div>
      <ExportButtons fbId={fbId} view={view} columns={columnsFor(view)} />
    </div>
  );

  return (
    <div className="mx-auto max-w-wide space-y-5">
      <PageHeader
        className="mb-1"
        breadcrumbs={[{ label: "Finanzübersichten", href: "/finanzen" }, { label: fb.name }]}
        title={fb.name}
        meta={accountModel ? <>
          <span>Konto: {accountModel.accountName}</span>
          <span>Haushaltsjahr {accountModel.year}</span>
          <span>Kassenbuch: {accountModel.cashbook ? <Link href={`/intern/kassenbuch/${accountModel.cashbook.id}`} className="text-link hover:underline">{accountModel.cashbook.name}</Link> : "keins"}</span>
        </> : <>
          <span>{accountNames.length > 1 ? "Konten" : "Konto"}:{" "}{accountNames.length ? accountNames.join(", ") : "— (in Einstellungen wählen)"}</span>
          <span>Quell-Boards: {accessibleCount}</span>
        </>}
        actions={<>
          <Link href={`/finanzen/${fbId}/antragsexport`} className="btn-secondary"><Icon icon={FileStack} />Antragsunterlagen exportieren</Link>
          {canEdit && <Link href={`/finanzen/${fbId}/plan`} className="btn-secondary"><Icon icon={Pencil} />Haushaltsplan bearbeiten</Link>}
          {manage && (
            <Link href={`/finanzen/${fbId}/einstellungen`} className="btn-secondary" aria-label="Einstellungen" title="Einstellungen">
              <Icon icon={Settings} />
              <span className="hidden lg:inline">Einstellungen</span>
            </Link>
          )}
        </>}
      />

      {accountModel && !accountModel.cashbook && (
        <p className="rounded-lg border border-subtle bg-neutral-50 px-4 py-3 text-sm text-secondary">
          {accountModel.cashbookUnreadable
            ? "Der Eigentümer dieser Finanzübersicht hat keinen Lesezugriff auf das Kassenbuch dieses Kontos und Jahres. Buchungen werden deshalb nicht berücksichtigt."
            : `Für dieses Konto gibt es noch kein Kassenbuch ${accountModel.year}. Live-Ausgaben zeigen bis dahin nur die eingeplanten Beträge offener Anträge.`}
        </p>
      )}
      {!accountModel && accountNames.length === 0 && (
        <p className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          Bitte in den Einstellungen mindestens ein „betroffenes Konto" und
          Quell-Boards wählen, damit Ausgaben geladen werden.
        </p>
      )}
      {inaccessible.length > 0 && (
        <p className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          <Icon icon={TriangleAlert} size={14} className="mr-1 inline align-[-2px]" />Daten könnten fehlen: Der Eigentümer dieser Finanzübersicht hat
          aktuell keinen Zugriff auf {inaccessible.length} verknüpfte(s)
          Quell-Board(s) ({inaccessible.map((s) => s.name).join(", ")}). Diese
          Karten werden nicht berücksichtigt.
        </p>
      )}

      <ClosedNotice closedAt={fb.closedAt} archived={await isAccountYearArchived(fb.accountId, fb.year)} what="Diese Finanzübersicht" />

      <FinanceTabs
        tabs={[
          {
            key: "antraege",
            label: `Anträge (${cardRows.length})`,
            content: (
              <AntraegeTable
                rows={cardRows}
                exports={[
                  { fbId, view: "antraege", label: "Nach Haushaltstitel:", columns: columnsFor("antraege") },
                  { fbId, view: "antraege_nr", label: "Nach Antragsnummer:", columns: columnsFor("antraege_nr") },
                ]}
              />
            ),
          },
          {
            key: "live",
            label: "Live-Ausgaben",
            content: (
              <>
                {tabToolbar("live", expenseNote)}
                <ExpenseTree
                  rows={live.rows}
                  unmatched={live.unmatched}
                  spentTotal={live.spentTotal}
                />
              </>
            ),
          },
          {
            key: "actual",
            label: "Tatsächliche Ausgaben",
            content: (
              <>
                {tabToolbar("actual", expenseNote)}
                <ExpenseTree
                  rows={actual.rows}
                  unmatched={actual.unmatched}
                  spentTotal={actual.spentTotal}
                />
              </>
            ),
          },
          {
            key: "plan",
            label: "Haushaltsplan",
            content: (
              <>
                {tabToolbar("plan")}
                {planView}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
