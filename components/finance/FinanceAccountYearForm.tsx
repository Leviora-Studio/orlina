// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";

/** Konto und Haushaltsjahr einer kontobasierten Finanzübersicht (festgelegt in der Jahre-Übersicht). */
export function FinanceAccountYearForm({ accountName, year, isAdmin }: { accountName: string; year: number; isAdmin: boolean }) {
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">
        Die Übersicht zeigt alle Anträge mit Einplanungen auf diesem Konto im Haushaltsjahr und alle Buchungen im
        Kassenbuch dieses Kontos und Jahres, unabhängig vom Antragsboard. Ihr Haushaltsplan liefert die Haushaltstitel
        für Einplanungen und Buchungen auf diesem Konto im selben Jahr.
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-secondary">Konto</dt><dd className="font-medium text-primary">{accountName}</dd>
        <dt className="text-secondary">Haushaltsjahr</dt><dd className="font-medium tabular-nums text-primary">{year}</dd>
      </dl>
      <p className="text-xs text-slate-500">
        Konto und Jahr werden in der {isAdmin ? <Link href="/admin/jahre" className="text-link hover:underline">Jahre-Übersicht</Link> : "Jahre-Übersicht"} festgelegt.
      </p>
    </div>
  );
}
