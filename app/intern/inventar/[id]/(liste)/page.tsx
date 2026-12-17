// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { Archive, ArrowRight, Settings } from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import Link from "next/link";
import {
  requireInventoryBoardAccess,
  canManageInventoryBoard,
  canConfigureInventorySettings,
  canEditInventoryBoard,
} from "@/lib/inventory";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import { maskHiddenInventoryFields, projectDisplayAvailability } from "@/lib/inventory-field-projection";
import {
  countInventoryItems,
  getInventoryNumbering,
  getInventoryOptions,
  listInventoryGroupNames,
  listInventoryItems,
  type InventoryItemView,
} from "@/lib/inventory-items";
import {
  countUntrackedLoans,
  listInventoryBoardLoanCards,
  type BoardLoanCard,
} from "@/lib/inventory-loans";
import {
  InventoryBoardView,
  type BoardItemRow,
} from "@/components/inventory/InventoryBoardView";
import { InventoryExport } from "@/components/inventory/InventoryExport";
import { HEADER_ACTIONS } from "@/components/ui/PageHeader";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { CountPill } from "@/components/ui/Badge";

/** Nach dem Maskieren nur die im Board angezeigten Felder an den Client geben. */
function toBoardRow(it: InventoryItemView, visible: ReadonlySet<string>): BoardItemRow {
  const masked = maskHiddenInventoryFields(it, visible);
  return {
    id: masked.id, name: masked.name, groupName: masked.groupName, number: masked.number,
    serialNumber: masked.serialNumber, vendor: masked.vendor, categoryIds: masked.categoryIds,
    categoryNames: masked.categoryNames, locationId: masked.locationId,
    locationName: masked.locationName,
    availability: projectDisplayAvailability(it, visible),
    quantity: masked.quantity,
    availableQuantity: visible.has("availability") ? masked.availableQuantity : null,
    openDefects: masked.openDefects, activeBorrower: masked.activeBorrower,
    activeUntil: masked.activeUntil, price: masked.price, purchaseDate: masked.purchaseDate,
  };
}

function fmtDate(s: string | null): string {
  if (!s) return "";
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}

export default async function InventoryBoardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { user, board } = await requireInventoryBoardAccess(Number(id));

  // Rechteprüfungen und Daten unabhängig voneinander → parallel laden.
  const [canEdit, manage, configure, visible, options, numbering, items, archivedCount, loanCards, untracked, allGroupNames] =
    await Promise.all([
      canEditInventoryBoard(user, board),
      canManageInventoryBoard(user, board),
      canConfigureInventorySettings(user, board),
      getVisibleInventoryFieldKeys(board.id),
      getInventoryOptions(board.id),
      getInventoryNumbering(board.id),
      listInventoryItems(board.id, ["active"]),
      countInventoryItems(board.id, ["defect", "lost"]),
      board.loanBoardId
        ? listInventoryBoardLoanCards(board.id)
        : Promise.resolve([] as BoardLoanCard[]),
      countUntrackedLoans(board.id),
      listInventoryGroupNames(board.id),
    ]);

  // Aufgabentracking: laufende Vorgänge erscheinen kompakt als Kanban-Karten.
  const trackingOn = board.loanBoardId != null;
  const columnMap = new Map<number, { id: number; name: string; cards: BoardLoanCard[] }>();
  for (const lc of loanCards) {
    let col = columnMap.get(lc.columnId);
    if (!col) {
      col = { id: lc.columnId, name: lc.columnName, cards: [] };
      columnMap.set(lc.columnId, col);
    }
    col.cards.push(lc);
  }
  const loanColumns = [...columnMap.values()];

  const toOpts = (rows: { id: number; name: string }[]) =>
    rows.map((r) => ({ id: r.id, name: r.name }));

  // Bestehende Obergruppen-Namen (aktiv + archiviert) für die suchbare Auswahl.
  const groupNames = Array.from(new Set(allGroupNames));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <BackLink href="/intern/inventar">Inventar</BackLink>
          <h1 className="text-2xl font-bold text-primary">{board.name}</h1>
          {board.description && (
            <p className="mt-0.5 text-sm text-muted">{board.description}</p>
          )}
        </div>
        <div className={HEADER_ACTIONS}>
          <InventoryExport boardId={board.id} visibleFields={[...visible]} />
          <Link
            href={`/intern/inventar/${board.id}/archiv`}
            className="btn-secondary"
          >
            <Icon icon={Archive} />
            Archiv{archivedCount > 0 ? ` (${archivedCount})` : ""}
          </Link>
          {configure && (
            <Link
              href={`/intern/inventar/${board.id}/einstellungen`}
              className="btn-secondary"
              aria-label="Einstellungen"
              title="Einstellungen"
            >
              <Icon icon={Settings} />
              <span className="hidden lg:inline">Einstellungen</span>
            </Link>
          )}
        </div>
      </div>

      {/* Aufgabentracking aktiv: kompakte Kanban-Übersicht der laufenden Vorgänge */}
      {trackingOn && loanCards.length > 0 && (
        <CollapsibleSection
          title={`Laufende Vorgänge (${loanCards.length})`}
          className="border-slate-200"
          defaultOpen
        >
          <div className="mb-2 flex justify-end">
            <Link
              href={`/intern/board/${board.loanBoardId}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"
            >
              Auf dem Board öffnen <Icon icon={ArrowRight} size={14} />
            </Link>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {loanColumns.map((col) => (
              <div
                key={col.id}
                className="min-w-[180px] flex-1 rounded-xl border border-subtle bg-sunken/50 p-2"
              >
                <div className="mb-2 flex items-center justify-between gap-2 px-1">
                  <span className="truncate text-xs font-semibold text-secondary">
                    {col.name}
                  </span>
                  <CountPill>{col.cards.length}</CountPill>
                </div>
                <ul className="space-y-1.5">
                  {col.cards.map((lc) => (
                    <li key={lc.loanId}>
                      <Link
                        href={`/intern/inventar/loan/${lc.loanId}`}
                        className="block rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs shadow-xs transition-colors duration-fast hover:border-strong hover:bg-surface-hover"
                      >
                        <span className="font-medium text-primary">
                          {lc.itemName}
                        </span>
                        <span className="text-secondary"> · {lc.borrower}</span>
                        {lc.endDate && (
                          <span className="mt-0.5 block text-2xs tabular-nums text-muted">
                            bis {fmtDate(lc.endDate)}
                          </span>
                        )}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </CollapsibleSection>
      )}

      {/* Sicherheitsnetz: Vorgänge ohne verknüpfte Karte (z. B. weil noch kein
          Ziel-Board gesetzt ist) würden sonst nirgends auftauchen. */}
      {untracked > 0 && (
        <div className="rounded-xl border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
          {untracked === 1
            ? "1 Leihvorgang ist keiner Board-Karte zugeordnet"
            : `${untracked} Leihvorgänge sind keiner Board-Karte zugeordnet`}
          {trackingOn
            ? " (vor der Verknüpfung angelegt)."
            : " — lege in den Einstellungen ein Ziel-Board für Leihvorgänge fest, um sie zu verfolgen."}
          {manage && (
            <>
              {" "}
              <Link
                href={`/intern/inventar/${board.id}/einstellungen`}
                className="font-medium underline"
              >
                Einstellungen öffnen
              </Link>
            </>
          )}
        </div>
      )}

      <InventoryBoardView
        canEdit={canEdit}
        boardId={board.id}
        visibleFields={Array.from(visible)}
        numberingEnabled={numbering?.enabled ?? false}
        initialOptions={{
          category: visible.has("category") ? toOpts(options.category) : [],
          location: visible.has("location") ? toOpts(options.location) : [],
          loan_status: toOpts(options.loan_status),
        }}
        groupNames={visible.has("group") ? groupNames : []}
        items={items.map((item) => toBoardRow(item, visible))}
      />
    </div>
  );
}
