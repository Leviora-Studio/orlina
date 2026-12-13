// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { ClipboardList, Package } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { additionalOwnedIds } from "@/lib/board-ownership";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getAccessibleInventoryBoards } from "@/lib/inventory";
import { sortByUserInventoryBoardOrder } from "@/lib/board-order";
import { SortableBoardGrid } from "@/components/SortableBoardGrid";
import { reorderInventoryBoardsAction } from "./actions";

export const metadata = { title: "Inventar — Orlina" };

export default async function InventarPage() {
  const user = await requireUser();
  const [ownedRows, accessible] = await Promise.all([
    additionalOwnedIds("inventory", user.id),
    getAccessibleInventoryBoards(user),
  ]);
  const inventoryOwnerships = new Set(ownedRows.map((r) => r.id));
  const boards = await sortByUserInventoryBoardOrder(user.id, accessible);

  return (
    <div className="space-y-6">
      <PageHeader
        className="!mb-0"
        title="Inventar"
        description="Inventar- und Entleihlisten verwalten."
        actions={
          <>
            {/* Anlagenverzeichnis: board-übergreifende Nur-Ansicht (für alle
                sichtbar, Einstellungen nur Admin). */}
            <Link href="/intern/inventar/gesamt" className="btn-secondary" title="Board-übergreifendes Anlagenverzeichnis — nur Ansicht">
              <Icon icon={ClipboardList} />
              Gesamtinventar
            </Link>
            <Link href="/intern/inventar/neu" className="btn-primary">
              + Neues Inventar
            </Link>
          </>
        }
      />

      {boards.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Package}
            title="Du hast noch kein Inventar."
            description="Lege ein eigenes Inventar an oder lass dir eines freigeben."
          />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            Tipp: Kacheln am Griff ziehen, um deine Reihenfolge festzulegen.
          </p>
          <SortableBoardGrid
            hrefBase="/intern/inventar/"
            action={reorderInventoryBoardsAction}
            boards={boards.map((b) => ({
              id: b.id,
              name: b.name,
              description: b.description,
              isOwner: b.ownerId === user.id || inventoryOwnerships.has(b.id),
            }))}
          />
        </>
      )}
    </div>
  );
}
