// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { fiscalYearOverview, listFiscalYears } from "@/lib/fiscal-years";
import { berlinYear } from "@/lib/finance-accounts";
import { Badge } from "@/components/ui/Badge";
import { CreateYearForm } from "@/components/admin/years/YearForms";

export default async function AdminYearsPage() {
  await requireAdmin();
  const years = await listFiscalYears();
  const overviews = (await Promise.all(years.map((year) => fiscalYearOverview(year.id)))).filter((row) => row != null);
  const next = years.length ? Math.max(...years.map((y) => y.year)) + 1 : berlinYear();
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-primary">Jahre-Übersicht</h2>
        <p className="mt-1 max-w-3xl text-sm text-secondary">
          Ein Haushaltsjahr bündelt Konten, je Konto genau ein Kassenbuch und eine Finanzübersicht, sowie die
          Antragsboards des Jahres. Zum Jahresabschluss werden erst alle Antragsboards, dann alle Kassenbücher und
          zuletzt alle Finanzübersichten gesperrt; danach lässt sich das Jahr ins Archiv verschieben.
        </p>
      </div>
      <CreateYearForm defaultYear={next} />
      {overviews.length === 0 ? (
        <p className="text-sm text-slate-500">Noch keine Haushaltsjahre.</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {overviews.map((year) => {
            const closed = year.boards.filter((b) => b.closedAt).length + year.accounts.reduce((sum, a) => sum + (a.cashbook?.closedAt ? 1 : 0) + (a.financeBoard?.closedAt ? 1 : 0), 0);
            const total = year.boards.length + year.accounts.reduce((sum, a) => sum + (a.cashbook ? 1 : 0) + (a.financeBoard ? 1 : 0), 0);
            return (
              <li key={year.id}>
                <Link href={`/admin/jahre/${year.id}`} className="card block space-y-2 p-4 hover:border-brand-200 hover:shadow-md">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-lg font-bold text-primary tabular-nums">{year.year}</span>
                    {year.archivedAt ? <Badge tone="neutral">Archiviert</Badge> : closed && closed === total ? <Badge tone="warning">Bereit zum Archivieren</Badge> : <Badge tone="brand">Offen</Badge>}
                  </div>
                  <p className="text-sm text-secondary">{year.accounts.length} Konto/Konten · {year.boards.length} Antragsboard(s) · {closed} von {total} gesperrt</p>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
