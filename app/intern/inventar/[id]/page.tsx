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
import { maskHiddenInventoryFields } from "@/lib/inventory-field-projection";
import {
  getInventoryNumbering,
  getInventoryOptions,
  listInventoryItems,
} from "@/lib/inventory-items";
import {
  countUntrackedLoans,
  listInventoryBoardLoanCards,
  type BoardLoanCard,
} from "@/lib/inventory-loans";
import { InventoryBoardView } from "@/components/inventory/InventoryBoardView";
import { InventoryExport } from "@/components/inventory/InventoryExport";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";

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
  const canEdit = await canEditInventoryBoard(user, board);
  const manage = (await canManageInventoryBoard(user, board));
  const configure = await canConfigureInventorySettings(user, board);

  const [visible, options, numbering, items, archived, loanCards, untracked] =
    await Promise.all([
      getVisibleInventoryFieldKeys(board.id),
      getInventoryOptions(board.id),
      getInventoryNumbering(board.id),
      listInventoryItems(board.id, ["active"]),
      listInventoryItems(board.id, ["defect", "lost"]),
      board.loanBoardId
        ? listInventoryBoardLoanCards(board.id)
        : Promise.resolve([] as BoardLoanCard[]),
      countUntrackedLoans(board.id),
    ]);

  // Aufgabentracking: laufende Vorgänge erscheinen kompakt als Kanban-Karten.
  const trackingOn = board.loanBoardId != null;
  const loanColumns: { id: number; name: string; cards: BoardLoanCard[] }[] = [];
  for (const lc of loanCards) {
    let col = loanColumns.find((c) => c.id === lc.columnId);
    if (!col) {
      col = { id: lc.columnId, name: lc.columnName, cards: [] };
      loanColumns.push(col);
    }
    col.cards.push(lc);
  }

  const toOpts = (rows: { id: number; name: string }[]) =>
    rows.map((r) => ({ id: r.id, name: r.name }));

  // Bestehende Obergruppen-Namen (aktiv + archiviert) für die suchbare Auswahl.
  const groupNames = Array.from(
    new Set(
      [...items, ...archived]
        .map((it) => (it.groupName ?? "").trim())
        .filter((g) => g !== ""),
    ),
  ).sort((a, b) => a.localeCompare(b, "de"));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <BackLink href="/intern/inventar">Inventar</BackLink>
          <h1 className="text-2xl font-bold text-primary">{board.name}</h1>
          {board.description && (
            <p className="text-sm text-slate-500">{board.description}</p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <InventoryExport boardId={board.id} />
          <Link
            href={`/intern/inventar/${board.id}/archiv`}
            className="btn-secondary"
          >
            <Icon icon={Archive} />
            Archiv{archived.length > 0 ? ` (${archived.length})` : ""}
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
                className="min-w-[170px] flex-1 rounded-lg border border-slate-200 bg-slate-50/60 p-2"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-slate-600">
                    {col.name}
                  </span>
                  <span className="shrink-0 rounded-full bg-slate-200 px-1.5 text-[10px] font-medium text-slate-600">
                    {col.cards.length}
                  </span>
                </div>
                <ul className="space-y-1">
                  {col.cards.map((lc) => (
                    <li key={lc.loanId}>
                      <Link
                        href={`/intern/inventar/loan/${lc.loanId}`}
                        className="block rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs transition hover:bg-brand-50"
                      >
                        <span className="font-medium text-slate-800">
                          {lc.itemName}
                        </span>
                        <span className="text-slate-500"> · {lc.borrower}</span>
                        {lc.endDate && (
                          <span className="block text-[10px] text-muted">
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
        <div className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">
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
        items={items.map(item => maskHiddenInventoryFields(item, visible))}
      />
    </div>
  );
}
