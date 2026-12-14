// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { and, count, inArray, isNull } from "drizzle-orm";
import { ChevronRight, Globe, Landmark } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolutions } from "@/lib/db/schema";
import { accessibleRegisters, resolutionsPublic } from "@/lib/resolutions/access";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { SortableCardGrid } from "@/components/SortableCardGrid";
import { sortByPersonalOrder } from "@/lib/board-order";
import { reorderResolutionRegistersAction } from "../actions";

export const metadata = { title: "Beschlussregister — Orlina" };

export default async function InternalResolutionsPage() {
  const user = await requireUser();
  // Admin-Reihenfolge ist der Standard; die persönliche Reihenfolge gilt nur für diese Ansicht.
  const [registers, isPublic] = await Promise.all([accessibleRegisters(user).then((rows) => sortByPersonalOrder("resolution_register", user.id, rows)), resolutionsPublic()]);
  const counts = registers.length
    ? new Map((await db.select({ id: resolutions.registerId, total: count() }).from(resolutions).where(and(isNull(resolutions.deletedAt), inArray(resolutions.registerId, registers.map((r) => r.id)))).groupBy(resolutions.registerId)).map((row) => [row.id, row.total]))
    : new Map<number, number>();
  return (
    <div className="space-y-6">
      <PageHeader
        title="Beschlussregister"
        description="Beschlüsse in den Unterregistern pflegen, für die du freigeschaltet bist. Das Gesamtregister zeigt alle öffentlichen Beschlüsse und zusätzlich die nicht öffentlichen aus deinen Unterregistern."
        badges={<Badge tone={isPublic ? "success" : "neutral"} icon={Globe}>{isPublic ? "öffentlich sichtbar" : "nicht öffentlich"}</Badge>}
      />
      <Link href="/intern/beschlussregister/gesamt" className="card group flex items-center justify-between gap-3 p-4 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md">
        <span className="flex items-center gap-3.5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70" aria-hidden><Icon icon={Landmark} size={20} /></span>
          <span>
            <span className="block font-semibold text-primary transition-colors group-hover:text-brand-700">Gesamtregister</span>
            <span className="block text-xs text-muted">Alle öffentlichen Beschlüsse aller Unterregister, dazu die nicht öffentlichen deiner Unterregister</span>
          </span>
        </span>
        <Icon icon={ChevronRight} className="text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-secondary" />
      </Link>
      {registers.length === 0 ? (
        <div className="card px-6 py-12 text-center text-sm text-muted">
          <p>Du bist noch für kein Unterregister freigeschaltet.</p>
          <p className="mt-1">Unterregister und Freigaben richtet die Administration im Admin-Panel ein.</p>
        </div>
      ) : (
        <section className="space-y-3" aria-labelledby="registers-title">
          <h2 id="registers-title" className="text-sm font-semibold text-primary">Deine Unterregister <span className="font-normal tabular-nums text-muted">· {registers.length}</span></h2>
          {registers.length > 1 && <p className="-mt-1 text-small text-muted">Ziehe Kacheln am Griff, um deine persönliche Reihenfolge festzulegen.</p>}
          <SortableCardGrid
            dndId="dnd-resolution-registers"
            label="Deine Unterregister"
            action={reorderResolutionRegistersAction}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
            items={registers.map((register) => ({ id: register.id, label: register.name, node: (
              <Link key={register.id} href={`/intern/beschlussregister/${register.id}`} className="card group flex h-full flex-col gap-2 p-5 transition-[border-color,box-shadow,transform] duration-fast group-hover:-translate-y-0.5 group-hover:border-brand-300/90 group-hover:shadow-md">
                <span className="flex items-start justify-between gap-2 pr-8">
                  <span className="min-w-0 break-words font-semibold text-primary transition-colors group-hover:text-brand-700">{register.name}</span>
                  <Icon icon={ChevronRight} className="mt-0.5 shrink-0 text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-secondary" />
                </span>
                {register.description && <span className="line-clamp-2 text-small text-secondary">{register.description}</span>}
                <span className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-3">
                  <span className="text-small tabular-nums text-muted">{counts.get(register.id) ?? 0} {(counts.get(register.id) ?? 0) === 1 ? "Beschluss" : "Beschlüsse"}</span>
                  <Badge tone={register.level === "write" ? "brand" : "neutral"}>{register.level === "write" ? "Lesen und schreiben" : "Lesen"}</Badge>
                </span>
              </Link>
            ) }))}
          />
        </section>
      )}
    </div>
  );
}
