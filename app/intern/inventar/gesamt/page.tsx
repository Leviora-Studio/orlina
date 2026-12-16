// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getOverviewItems } from "@/lib/inventory-overview";
import { OverviewExport } from "@/components/inventory/OverviewExport";
import { OverviewTable } from "@/components/inventory/OverviewTable";
import { formatEuro } from "@/components/inventory/table";

export const metadata = { title: "Gesamtinventar — Orlina" };

const euro = formatEuro;

/**
 * Read-only Anlagenverzeichnis: board-übergreifende Gesamtübersicht. Sichtbar
 * für jeden eingeloggten Nutzer; die Einstellungen (Boards, Mindestpreis) macht
 * nur der Admin unter /admin/inventar/gesamt.
 */
export default async function InventoryOverviewViewPage() {
  const user = await requireUser();
  const overview = await getOverviewItems();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <BackLink href="/intern/inventar">Inventar</BackLink>
          <h1 className="text-2xl font-bold text-primary">
            Gesamtinventar (Anlagenverzeichnis)
          </h1>
          <p className="text-sm text-muted">
            Board-übergreifende Übersicht aller Artikel ab einem Mindestpreis —
            einzeln gelistet für gesetzliche Nachweise. Nur Ansicht.
          </p>
        </div>
        {user.role === "admin" && (
          <Link
            href="/admin/inventar/gesamt"
            className="btn-secondary shrink-0"
          >
            Einstellungen
          </Link>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-primary">
          Artikel ({overview.items.length}) — Gesamtwert {euro(overview.total)}
        </h2>
        <OverviewExport />
      </div>

      {overview.items.length === 0 ? (
        <div className="card px-6 py-12 text-center text-sm text-muted">
          Keine Artikel im Anlagenverzeichnis. Der Admin legt unter{" "}
          <code>Einstellungen</code> fest, welche Inventare ab welchem
          Mindestpreis einfließen.
        </div>
      ) : (
        <OverviewTable items={overview.items} total={overview.total} hiddenPrices={overview.hiddenPrices} />
      )}
    </div>
  );
}
