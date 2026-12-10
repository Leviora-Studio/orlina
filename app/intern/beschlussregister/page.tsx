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

export const metadata = { title: "Beschlussregister — Orlina" };

export default async function InternalResolutionsPage() {
  const user = await requireUser();
  const [registers, isPublic] = await Promise.all([accessibleRegisters(user), resolutionsPublic()]);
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
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {registers.map((register) => (
            <Link key={register.id} href={`/intern/beschlussregister/${register.id}`} className="card group flex flex-col gap-2.5 p-5 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md">
              <span className="flex items-start justify-between gap-2">
                <span className="break-words font-semibold text-primary transition-colors group-hover:text-brand-700">{register.name}</span>
                <Badge tone={register.level === "write" ? "brand" : "neutral"}>{register.level === "write" ? "Lesen und schreiben" : "Lesen"}</Badge>
              </span>
              {register.description && <span className="line-clamp-2 text-sm text-secondary">{register.description}</span>}
              <span className="mt-auto text-small tabular-nums text-muted">{counts.get(register.id) ?? 0} {(counts.get(register.id) ?? 0) === 1 ? "Beschluss" : "Beschlüsse"}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
