// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import { ResolutionFilterForm } from "@/components/resolutions/ResolutionFilterForm";
import { ResolutionList } from "@/components/resolutions/ResolutionList";
import { accessibleRegisters } from "@/lib/resolutions/access";
import { listResolutions, parseResolutionFilters, publicRegisters, resolutionYears, SORT_OPTIONS, STATUS_FILTERS, type ResolutionScope } from "@/lib/resolutions/query";

export const metadata = { title: "Gesamtregister — Orlina" };
const BASE = "/intern/beschlussregister/gesamt";

/**
 * Internes Gesamtregister: alle öffentlichen Beschlüsse wie auf der öffentlichen Seite,
 * dazu die nicht öffentlichen Beschlüsse der Unterregister, für die die Person
 * mindestens Leserechte hat (Admins: alle).
 */
export default async function InternalTotalRegisterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const readable = await accessibleRegisters(user);
  const internalIds = readable.map((register) => register.id);
  // Unterregister mit öffentlichen Beschlüssen plus die eigenen freigegebenen.
  const registers = await publicRegisters(internalIds);
  const ids = registers.map((register) => register.id);
  const filters = parseResolutionFilters(await searchParams, ids);
  const scope: ResolutionScope = { registerIds: ids, publicOnly: true, internalRegisterIds: internalIds };
  const [result, years] = await Promise.all([listResolutions(scope, filters), resolutionYears(scope)]);
  const withInternal = internalIds.length > 0;
  return (
    <div className="mx-auto max-w-detail space-y-5">
      <PageHeader
        title="Gesamtregister"
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: "Gesamtregister" }]}
        description={withInternal
          ? "Alle öffentlichen Beschlüsse aller Unterregister, dazu die nicht öffentlichen Beschlüsse der Unterregister, für die du freigeschaltet bist. Diese sind mit „Nicht öffentlich“ gekennzeichnet und erscheinen nicht auf der öffentlichen Seite."
          : "Alle öffentlichen Beschlüsse aller Unterregister, genau wie im öffentlichen Beschlussregister."}
      />
      {registers.length === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">Aktuell gibt es keine Beschlüsse, die du hier sehen kannst.</div>
      ) : (
        <>
          <ResolutionFilterForm action={BASE} q={filters.q} status={filters.status} statuses={STATUS_FILTERS} sort={filters.sort} sorts={SORT_OPTIONS} year={filters.year ? String(filters.year) : ""} years={years} registers={registers} selectedRegisters={filters.registerIds} visibility={filters.visibility} showVisibility={withInternal} />
          <ResolutionList
            {...result}
            filters={filters}
            basePath={BASE}
            detailHref={(row) => (row.isPublic ? `${BASE}/${row.id}` : `/intern/beschlussregister/beschluss/${row.id}`)}
            showRegister={registers.length > 1}
            showVisibility={withInternal}
            emptyText={filters.registerIds?.length === 0 ? "Kein Unterregister ausgewählt." : "Keine Beschlüsse gefunden. Passe Suche oder Filter an."}
          />
        </>
      )}
    </div>
  );
}
