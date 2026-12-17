// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import Link from "next/link";
import { Archive } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import * as T from "@/components/inventory/table";
import { requireInventoryBoardAccess } from "@/lib/inventory";
import { listInventoryItems } from "@/lib/inventory-items";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import { DeletedFileAuditGroups } from "@/components/FileAuditList";
import { deletedItemsFileAuditView } from "@/lib/file-audit";
import {
  conditionClass,
  conditionLabel,
} from "@/lib/inventory-condition";

export const metadata = { title: "Inventar-Archiv — Orlina" };

export default async function InventoryArchivePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { board } = await requireInventoryBoardAccess(Number(id));
  const [items, visible, deletedItemLogs] = await Promise.all([
    listInventoryItems(board.id, ["defect", "lost"]),
    getVisibleInventoryFieldKeys(board.id),
    deletedItemsFileAuditView(board.id),
  ]);

  return (
    <div className="space-y-5">
      <div>
        <BackLink href={`/intern/inventar/${board.id}`}>{board.name}</BackLink>
        <h1 className="text-2xl font-bold text-primary">Archiv</h1>
        <p className="mt-0.5 text-sm text-muted">
          Defekte und verloren gegangene Gegenstände — zur Nachvollziehbarkeit.
          Über den Gegenstand lässt sich der Zustand wieder ändern.
        </p>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <EmptyState icon={Archive} title="Keine archivierten Gegenstände." description="Defekte oder verloren gegangene Gegenstände erscheinen hier." />
        </div>
      ) : (
        <div className={T.tableCard}>
          <div className={T.tableScroll}>
          <table className={T.tableEl}>
            <thead className={T.theadRow}>
              <tr>
                <th scope="col" className={T.th}>Bezeichnung</th>
                <th scope="col" className={T.th}>Inv.-Nr.</th>
                <th scope="col" className={T.th}>Zustand</th>
                <th scope="col" className={T.th}>Notiz</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id} className="transition-colors duration-fast hover:bg-surface-hover">
                  <td className={`${T.td} min-w-[14rem]`}>
                    <Link
                      href={`/intern/inventar/item/${it.id}`}
                      className="font-medium text-link hover:underline"
                    >
                      {it.name || "—"}
                    </Link>
                  </td>
                  <td className={T.tdId}>{visible.has("number") && it.number ? it.number : <span className={T.empty}>—</span>}</td>
                  <td className={`${T.td} whitespace-nowrap`}>
                    {visible.has("condition") ? (
                      <span
                        className={`inline-flex h-6 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium ${conditionClass(it.condition)}`}
                      >
                        {conditionLabel(it.condition)}
                      </span>
                    ) : (
                      <span className={T.empty}>—</span>
                    )}
                  </td>
                  <td className={`${T.tdMuted} min-w-[12rem]`}>
                    {visible.has("condition") && it.conditionNote ? it.conditionNote : <span className={T.empty}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-primary">Dateiprotokoll gelöschter Gegenstände ({deletedItemLogs.length})</h2>
        <p className="text-sm text-muted">
          Das Dateiprotokoll ist unveränderlich: Auch nach dem Löschen eines
          Gegenstands bleibt nachvollziehbar, wer wann welche Datei hochgeladen
          oder gelöscht hat. Es endet erst mit dem endgültigen Löschen des ganzen Inventars.
        </p>
        <DeletedFileAuditGroups groups={deletedItemLogs} emptyText="Keine gelöschten Gegenstände mit Dateiprotokoll." />
      </section>
    </div>
  );
}
