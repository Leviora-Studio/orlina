// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { Archive, FolderClosed } from "lucide-react";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isArchiveReader } from "@/lib/archive-access";
import { archivedYears } from "@/lib/fiscal-years";
import { formatDateTime } from "@/lib/dates";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";

export default async function ArchivePage() {
  // Auch hier prüfen: Das Layout läuft bei Client-Navigationen nicht zwingend erneut.
  if (!(await isArchiveReader(await requireUser()))) notFound();
  const years = await archivedYears();
  return (
    <div className="mx-auto max-w-wide space-y-5">
      <PageHeader title="Archiv" meta={<span>Abgeschlossene Haushaltsjahre · nur lesend</span>} />
      {years.length === 0 ? (
        <div className="card"><EmptyState icon={Archive} title="Noch keine archivierten Haushaltsjahre" description="Archivierte Jahre erscheinen hier mit ihren Antragsboards, Kassenbüchern und Finanzübersichten." /></div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {years.map((year) => (
            <li key={year.id}>
              <Link href={`/archiv/${year.year}`} className="card flex items-start gap-3 p-4 hover:border-brand-200 hover:shadow-md">
                <Icon icon={FolderClosed} size={24} className="mt-0.5 text-brand-600" />
                <span className="min-w-0">
                  <span className="block text-lg font-bold tabular-nums text-primary">{year.year}</span>
                  <span className="block text-sm text-secondary">{year.boards.length} Antragsboard(s) · {year.accounts.filter((a) => a.cashbook).length} Kassenbuch/-bücher · {year.accounts.filter((a) => a.financeBoard).length} Finanzübersicht(en)</span>
                  {year.archivedAt && <span className="mt-1 block text-xs text-muted">Archiviert am {formatDateTime(year.archivedAt)}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
