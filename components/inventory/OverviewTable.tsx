// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { conditionClass, conditionLabel } from "@/lib/inventory-condition";
import type { OverviewItem } from "@/lib/inventory-overview";
import * as T from "./table";

const DASH = <span className={T.empty}>—</span>;

/** Anlagenverzeichnis (Gesamtinventar) als Tabelle — intern und im Admin-Panel. */
export function OverviewTable({ items, total, hiddenPrices = 0 }: { items: OverviewItem[]; total: number; hiddenPrices?: number }) {
  return (
    <div className={T.tableCard}>
      <div className={T.tableScroll}>
        <table className={T.tableEl}>
          <thead className={T.theadRow}>
            <tr>
              <th scope="col" className={T.th}>Inventar</th>
              <th scope="col" className={T.th}>Inv.-Nr.</th>
              <th scope="col" className={T.th}>Bezeichnung</th>
              <th scope="col" className={T.th}>Zustand</th>
              <th scope="col" className={T.th}>Seriennr.</th>
              <th scope="col" className={T.th}>Kaufdatum</th>
              <th scope="col" className={T.th}>Händler</th>
              <th scope="col" className={T.thRight}>Einzelpreis</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.itemId} className="transition-colors duration-fast hover:bg-surface-hover">
                <td className={`${T.tdMuted} min-w-[9rem]`}>{it.boardName}</td>
                <td className={T.tdId}>{it.number ?? DASH}</td>
                <td className={`${T.td} min-w-[14rem] font-medium text-primary`}>{it.name}</td>
                <td className={`${T.td} whitespace-nowrap`}>
                  {it.condition == null ? DASH : (
                    <span className={`inline-flex h-6 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium ${conditionClass(it.condition)}`}>
                      {conditionLabel(it.condition)}
                    </span>
                  )}
                </td>
                <td className={T.tdId}>{it.serialNumber ?? DASH}</td>
                <td className={`${T.td} whitespace-nowrap tabular-nums text-secondary`}>
                  {it.purchaseDate ? T.formatIsoDate(it.purchaseDate) : DASH}
                </td>
                <td className={`${T.tdMuted} min-w-[8rem]`}>{it.vendor ?? DASH}</td>
                <td className={`${T.tdRight} font-medium`}>{it.price == null ? DASH : T.formatEuro(it.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={T.tfootRow}>
              <td className="border-t-2 px-4 py-3" colSpan={7}>
                Gesamtwert
                {hiddenPrices > 0 && (
                  <span className="ml-2 text-xs font-normal text-muted">
                    (ohne {hiddenPrices} Artikel mit ausgeblendetem Preis)
                  </span>
                )}
              </td>
              <td className="whitespace-nowrap border-t-2 px-4 py-3 text-right tabular-nums">{T.formatEuro(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
