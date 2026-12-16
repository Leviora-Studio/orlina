// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { ChevronRight, Globe, Landmark } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { RegisterGrid, loadRegisterTiles } from "@/components/resolutions/RegisterGrid";

export const metadata = { title: "Beschlussregister — Orlina" };

export default async function InternalResolutionsPage() {
  const user = await requireUser();
  // Admin-Reihenfolge ist der Standard; die persönliche Reihenfolge gilt nur für diese Ansicht.
  const [{ registers, counts }, isPublic] = await Promise.all([loadRegisterTiles(user), resolutionsPublic()]);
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
          <RegisterGrid registers={registers} counts={counts} />
        </section>
      )}
    </div>
  );
}
