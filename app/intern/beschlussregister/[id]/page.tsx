// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { requireRegister } from "@/lib/resolutions/access";
import { listResolutions, parseResolutionFilters, resolutionYears, SORT_OPTIONS, STATUS_FILTERS } from "@/lib/resolutions/query";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { ResolutionFilterForm } from "@/components/resolutions/ResolutionFilterForm";
import { ResolutionList } from "@/components/resolutions/ResolutionList";

export const metadata = { title: "Unterregister — Orlina" };

/** Interne Ansicht eines Unterregisters: alle Beschlüsse einschließlich nicht öffentlicher. */
export default async function RegisterPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const access = await requireRegister(user, Number((await params).id)).catch(() => null);
  if (!access) notFound();
  const { register, level } = access;
  const base = `/intern/beschlussregister/${register.id}`;
  const filters = parseResolutionFilters(await searchParams, [register.id]);
  const scope = { registerIds: [register.id], publicOnly: false };
  const [result, years] = await Promise.all([listResolutions(scope, filters), resolutionYears(scope)]);
  return (
    <div className="mx-auto max-w-detail space-y-5">
      <PageHeader
        title={register.name}
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: register.name }]}
        badges={<Badge tone={level === "write" ? "brand" : "neutral"}>{level === "write" ? "Lesen und schreiben" : "Lesen"}</Badge>}
        description={register.description ?? undefined}
        actions={level === "write" ? <Link href={`${base}/neu`} className="btn-primary"><Icon icon={Plus} />Neuer Beschluss</Link> : undefined}
      />
      <ResolutionFilterForm action={base} q={filters.q} status={filters.status} statuses={STATUS_FILTERS} sort={filters.sort} sorts={SORT_OPTIONS} year={filters.year ? String(filters.year) : ""} years={years} registers={[]} selectedRegisters={null} visibility={filters.visibility} showVisibility />
      <ResolutionList {...result} filters={filters} basePath={base} detailHref={(row) => `/intern/beschlussregister/beschluss/${row.id}`} showRegister={false} showVisibility emptyText={result.total === 0 && !filters.q && filters.status === "active" && !filters.year && filters.visibility === "all" ? (level === "write" ? "Noch keine Beschlüsse in Kraft. Lege den ersten Beschluss an." : "Noch keine Beschlüsse in Kraft.") : "Keine Beschlüsse gefunden. Passe Suche oder Filter an."} />
    </div>
  );
}
