// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpenText, ChartPie, FolderOpen, SquareKanban, type LucideIcon } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { isArchiveReader } from "@/lib/archive-access";
import { archivedYears } from "@/lib/fiscal-years";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";

function Folder({ icon, title, items }: { icon: LucideIcon; title: string; items: { href: string; name: string; hint?: string }[] }) {
  return (
    <section className="card">
      <h2 className="flex items-center gap-2 border-b border-subtle px-5 py-3 text-base font-semibold text-primary">
        <Icon icon={FolderOpen} className="text-brand-600" />{title}<span className="text-sm font-normal text-muted">({items.length})</span>
      </h2>
      {items.length === 0 ? <p className="px-5 py-4 text-sm text-muted">Keine Einträge.</p> : (
        <ul className="divide-y divide-subtle">
          {items.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-surface-hover">
                <Icon icon={icon} className="text-muted" />
                <span className="min-w-0 flex-1 font-medium text-link">{item.name}</span>
                {item.hint && <span className="text-xs text-muted">{item.hint}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function ArchiveYearPage({ params }: { params: Promise<{ year: string }> }) {
  // Auch hier prüfen: Das Layout läuft bei Client-Navigationen nicht zwingend erneut.
  if (!(await isArchiveReader(await requireUser()))) notFound();
  const value = Number((await params).year);
  const year = (await archivedYears()).find((row) => row.year === value);
  if (!year) notFound();
  return (
    <div className="mx-auto max-w-wide space-y-5">
      <PageHeader
        breadcrumbs={[{ label: "Archiv", href: "/archiv" }, { label: String(year.year) }]}
        title={`Haushaltsjahr ${year.year}`}
        meta={<span>Gesperrt und archiviert · nur lesend</span>}
      />
      <div className="grid gap-5 lg:grid-cols-3">
        <Folder icon={SquareKanban} title="Antragsboards" items={year.boards.map((b) => ({ href: `/intern/board/${b.id}`, name: b.name }))} />
        <Folder icon={BookOpenText} title="Kassenbücher" items={year.accounts.flatMap((a) => a.cashbook ? [{ href: `/intern/kassenbuch/${a.cashbook.id}`, name: a.cashbook.name, hint: a.accountName }] : [])} />
        <Folder icon={ChartPie} title="Finanzübersichten" items={year.accounts.flatMap((a) => a.financeBoard ? [{ href: `/finanzen/${a.financeBoard.id}`, name: a.financeBoard.name, hint: a.accountName }] : [])} />
      </div>
    </div>
  );
}
