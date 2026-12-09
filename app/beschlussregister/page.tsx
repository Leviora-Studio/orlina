// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { FileSignature } from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { Icon } from "@/components/ui/Icon";
import { ResolutionFilterForm } from "@/components/resolutions/ResolutionFilterForm";
import { ResolutionList } from "@/components/resolutions/ResolutionList";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { portalHref, RESOLUTIONS_PATH } from "@/lib/resolutions/hosts";
import { listResolutions, parseResolutionFilters, publicRegisters, resolutionYears, SORT_OPTIONS, STATUS_FILTERS } from "@/lib/resolutions/query";

export const dynamic = "force-dynamic";
export const metadata = { title: "Beschlussregister" };

/** Öffentliches Gesamtregister; nur sichtbar, wenn der Admin es freigeschaltet hat. */
export default async function PublicResolutionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!(await resolutionsPublic())) notFound();
  const registers = await publicRegisters();
  const ids = registers.map((register) => register.id);
  const filters = parseResolutionFilters(await searchParams, ids);
  const scope = { registerIds: ids, publicOnly: true };
  const [result, years] = await Promise.all([listResolutions(scope, filters), resolutionYears(scope)]);
  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="beschluesse" />
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-primary">Beschlussregister</h1>
          <p className="mt-2 max-w-prose text-base text-secondary">Hier findest du die veröffentlichten Beschlüsse. Standardmäßig siehst du alle Beschlüsse, die aktuell in Kraft sind; unter „Außer Kraft“ und „Alle“ auch aufgehobene.</p>
        </div>
        <a href={portalHref("/")} className="btn-secondary shrink-0"><Icon icon={FileSignature} />Antrag stellen</a>
      </div>
      {registers.length === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">Aktuell sind keine Beschlüsse veröffentlicht.</div>
      ) : (
        <div className="space-y-5">
          <ResolutionFilterForm action={RESOLUTIONS_PATH} q={filters.q} status={filters.status} statuses={STATUS_FILTERS} sort={filters.sort} sorts={SORT_OPTIONS} year={filters.year ? String(filters.year) : ""} years={years} registers={registers} selectedRegisters={filters.registerIds} />
          <ResolutionList {...result} filters={filters} basePath={RESOLUTIONS_PATH} detailHref={(row) => `${RESOLUTIONS_PATH}/${row.id}`} showRegister={registers.length > 1} emptyText={filters.registerIds?.length === 0 ? "Kein Unterregister ausgewählt." : "Keine Beschlüsse gefunden. Passe Suche oder Filter an."} />
        </div>
      )}
    </main>
  );
}
