// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { ACTION_ROW } from "@/components/ui/action-row";
import Link from "next/link";
import { BookOpenText, ChartPie, ChevronRight, FileSignature } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { requireAdmin } from "@/lib/auth";
import { count } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import {
  cards,
  emailOutbox,
  boards,
  groups,
  feedbackAreas,
  locations,
  users,
} from "@/lib/db/schema";

async function tally(table: PgTable): Promise<number> {
  const [row] = await db.select({ c: count() }).from(table);
  return row?.c ?? 0;
}

export default async function AdminOverview() {
  // Nicht nur im Layout: Guard in JEDEM Handler (CLAUDE.md) — Layout-Guards
  // greifen bei segmentgenauen RSC-Navigationsrequests nicht zwingend.
  await requireAdmin();

  const stats: { label: string; value: number; href?: string }[] = [
    { label: "E-Mail / SMTP", value: await tally(emailOutbox), href: "/admin/email" },
    { label: "Nutzer", value: await tally(users), href: "/admin/users" },
    { label: "Gruppen", value: await tally(groups), href: "/admin/groups" },
    { label: "Boards", value: await tally(boards), href: "/admin/boards" },
    { label: "Standorte", value: await tally(locations), href: "/admin/standorte" },
    {
      label: "Feedback-Bereiche",
      value: await tally(feedbackAreas),
      href: "/admin/umfragen",
    },
    { label: "Karten", value: await tally(cards) },
  ];
  const label = (value: number, singular: string, plural: string) => `${value.toLocaleString("de-DE")} ${value === 1 ? singular : plural}`;
  return (
    <div className="space-y-6">
      <section className="card p-5">
        <h2 className="text-base font-semibold text-primary">Schnellzugriff</h2>
        <div className={`mt-3 ${ACTION_ROW}`}>
          <Link href="/admin/antragsboards" className="btn-secondary"><Icon icon={FileSignature} />Antragsboards verwalten / erstellen</Link>
          <Link href="/admin/kassenbuecher" className="btn-secondary"><Icon icon={BookOpenText} />Kassenbücher verwalten / erstellen</Link>
          <Link href="/admin/finanzboards" className="btn-secondary"><Icon icon={ChartPie} />Finanzboards</Link>
        </div>
      </section>
      <section className="card overflow-hidden">
        <div className="border-b border-subtle bg-surface-hover px-5 py-4">
          <h2 className="text-base font-semibold text-primary">Bestand</h2>
          <p className="mt-0.5 text-small text-muted">Anzahl der Einträge je Bereich, einschließlich Einträgen im Papierkorb.</p>
        </div>
        <ul className="divide-y divide-subtle">
          {stats.map((s) => {
            const inner = (
              <>
                <span className="text-sm font-medium text-primary">{s.label}</span>
                <span className="flex items-center gap-3">
                  <span className="inline-flex min-w-8 items-center justify-center rounded-full bg-sunken px-2.5 py-0.5 text-xs font-semibold tabular-nums text-primary">{s.value.toLocaleString("de-DE")}</span>
                  {s.href && <Icon icon={ChevronRight} className="text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-secondary" />}
                </span>
              </>
            );
            return (
              <li key={s.label}>
                {s.href ? (
                  <Link href={s.href} className="group flex items-center justify-between gap-4 px-5 py-3.5 transition-colors duration-fast hover:bg-surface-hover" aria-label={`${s.label}: ${label(s.value, "Eintrag", "Einträge")}`}>
                    {inner}
                  </Link>
                ) : (
                  <div className="flex items-center justify-between gap-4 px-5 py-3.5">{inner}</div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
