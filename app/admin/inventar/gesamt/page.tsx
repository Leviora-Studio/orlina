// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import { activeRows } from "@/lib/trash-visibility";
import Link from "next/link";
import { asc } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { inventoryBoards } from "@/lib/db/schema";
import { getOverviewItems } from "@/lib/inventory-overview";
import { OverviewExport } from "@/components/inventory/OverviewExport";
import { OverviewTable } from "@/components/inventory/OverviewTable";
import { formatEuro } from "@/components/inventory/table";
import { ConfirmButton } from "@/components/ConfirmButton";
import { SubmitButton } from "@/components/SubmitButton";
import {
  setOverviewMinPriceAction,
  setBoardOverviewConfirmedAction,
} from "./actions";

export const metadata = { title: "Inventar-Gesamtübersicht — Orlina" };

const euro = formatEuro;

export default async function InventoryOverviewPage() {
  await requireAdmin();
  const [boards, overview] = await Promise.all([
    db
      .select({
        id: inventoryBoards.id,
        name: inventoryBoards.name,
        includeInOverview: inventoryBoards.includeInOverview,
      })
      .from(inventoryBoards).where(activeRows.inventoryBoards)
      .orderBy(asc(inventoryBoards.name)),
    getOverviewItems(),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <BackLink href="/admin/inventar">Inventar</BackLink>
          <h2 className="text-lg font-semibold">
            Gesamtübersicht — Einstellungen
          </h2>
          <p className="text-sm text-muted">
            Lege fest, welche Inventare ab welchem Mindestpreis ins
            Anlagenverzeichnis einfließen. Die reine Ansicht sehen alle Nutzer
            unter Inventar → Gesamtinventar.
          </p>
        </div>
        <Link
          href="/intern/inventar/gesamt"
          className="btn-secondary shrink-0"
        >
          Zur Ansicht
        </Link>
      </div>

      {/* Einstellungen */}
      <div className="card space-y-4 p-5">
        <form
          action={setOverviewMinPriceAction}
          className="flex flex-wrap items-end gap-2"
        >
          <div>
            <label htmlFor="minPrice" className="label">
              Mindestpreis (€)
            </label>
            <input
              id="minPrice"
              name="minPrice"
              inputMode="decimal"
              className="input w-40"
              defaultValue={(overview.minPrice / 100).toFixed(2).replace(".", ",")}
            />
          </div>
          <SubmitButton className="btn-primary">Übernehmen</SubmitButton>
        </form>

        <div>
          <p className="label">Einbezogene Inventare</p>
          <div className="space-y-1.5">
            {boards.length === 0 && (
              <p className="text-sm text-muted">Keine Inventare vorhanden.</p>
            )}
            {boards.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-subtle px-3.5 py-2"
              >
                <span className="min-w-0 text-sm text-primary">{b.name}</span>
                <span className="flex items-center gap-3">
                  <span
                    className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${
                      b.includeInOverview
                        ? "bg-success-50 text-success-800"
                        : "bg-neutral-100 text-secondary"
                    }`}
                  >
                    {b.includeInOverview ? "einbezogen" : "nicht einbezogen"}
                  </span>
                  <ConfirmButton action={setBoardOverviewConfirmedAction.bind(null,b.id,!b.includeInOverview)} label={b.includeInOverview?"Entfernen":"Einbeziehen"} title={b.includeInOverview?"Aus Gesamtinventar ausschließen":"In Gesamtinventar einbeziehen"} message="Die Einbeziehung dieses Inventars in das Gesamtinventar wird geändert. Einzelne Gegenstände werden dadurch nicht gelöscht." confirmLabel="Bestätigen" requireTyped={b.includeInOverview?"AUSSCHLIESSEN":"EINBEZIEHEN"} className="btn-secondary"/>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Liste */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          Artikel ({overview.items.length}) — Gesamtwert {euro(overview.total)}
        </h3>
        <OverviewExport />
      </div>

      {overview.items.length === 0 ? (
        <div className="card px-6 py-12 text-center text-sm text-muted">
          Keine Artikel ≥ Mindestpreis in den einbezogenen Inventaren.
        </div>
      ) : (
        <OverviewTable items={overview.items} total={overview.total} hiddenPrices={overview.hiddenPrices} />
      )}
    </div>
  );
}
