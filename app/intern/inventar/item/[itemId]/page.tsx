// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isDbId } from "@/lib/db-id";
import { canEditInventoryBoard, requireInventoryBoardAccess } from "@/lib/inventory";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import { maskInventoryItemDetail } from "@/lib/inventory-field-projection";
import {
  getInventoryItemById,
  getInventoryItemView,
  getInventoryNumbering,
  getInventoryOptions,
  listInventoryGroupNames,
} from "@/lib/inventory-items";
import { listDefects, listLoans } from "@/lib/inventory-loans";
import { listInventoryAttachments } from "@/lib/inventory-attachments";
import { toClientInventoryAttachment } from "@/lib/inventory-attachment-kinds";
import { ItemDetail } from "@/components/inventory/ItemDetail";
import { FileAuditList } from "@/components/FileAuditList";
import { inventoryFileAuditView } from "@/lib/file-audit";

export default async function InventoryItemPage({
  params,
}: {
  params: Promise<{ itemId: string }>;
}) {
  // Anmeldung vor jeder Abfrage; fehlende und fremde Gegenstände ergeben 404.
  await requireUser();
  const { itemId } = await params;
  const id = Number(itemId);
  if (!isDbId(id)) notFound();
  const item = await getInventoryItemById(id);
  if (!item) notFound();
  const { user, board } = await requireInventoryBoardAccess(item.boardId);
  const canEdit = await canEditInventoryBoard(user, board);

  const [
    view,
    options,
    visible,
    numbering,
    loans,
    defects,
    attachments,
    groupNames,
  ] = await Promise.all([
    getInventoryItemView(id),
    getInventoryOptions(board.id),
    getVisibleInventoryFieldKeys(board.id),
    getInventoryNumbering(board.id),
    listLoans(id),
    listDefects(id),
    listInventoryAttachments(id),
    listInventoryGroupNames(board.id),
  ]);
  const fileLog = await inventoryFileAuditView(id);
  if (!view) notFound();

  const toOpts = (rows: { id: number; name: string }[]) =>
    rows.map((r) => ({ id: r.id, name: r.name }));

  return (
    <>
      <ItemDetail
        canEdit={canEdit}
        item={maskInventoryItemDetail(view, visible, canEdit)}
      boardName={board.name}
      visibleFields={Array.from(visible)}
      options={{
        category: visible.has("category") ? toOpts(options.category) : [],
        location: visible.has("location") ? toOpts(options.location) : [],
        loan_status: toOpts(options.loan_status),
      }}
        groupNames={visible.has("group") ? groupNames : []}
        numberingEnabled={numbering?.enabled ?? false}
        // listLoans liefert keine öffentlichen Status-Tokens (auch nicht für Schreibende).
        loans={loans}
        defects={defects}
        // Nur die angezeigten Kaufbelege, ohne Speicherpfade (Ausweise und
        // Vorgangsdateien stehen auf der Vorgangsseite).
        attachments={{ receipt: attachments.receipt.map(toClientInventoryAttachment), loan_request: [], loan_contract: [], student_card: [], other: [] }}
        hasCert={!!user.certSubject}
      />
      <section className="card mx-auto mt-6 max-w-detail space-y-3 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Dateiprotokoll</h2><p className="text-xs text-muted">Unveränderlich · neueste zuerst</p></div>
        <p className="text-xs text-muted">Jedes Hochladen, Bearbeiten und Löschen von Dateien dieses Gegenstands wird mit Person, Zeitpunkt und Prüfsumme festgehalten.</p>
        <FileAuditList entries={fileLog} />
      </section>
    </>
  );
}
