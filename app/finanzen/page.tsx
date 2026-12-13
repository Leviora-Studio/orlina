// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { additionalOwnedIds } from "@/lib/board-ownership";
import { requireUser } from "@/lib/auth";
import { getAccessibleFinanceBoards } from "@/lib/finance";
import { sortByUserFinanceBoardOrder } from "@/lib/board-order";
import { SortableBoardGrid } from "@/components/SortableBoardGrid";
import { reorderFinanceBoardsAction } from "./actions";
import { EmptyState } from "@/components/ui/EmptyState";
import { Landmark } from "lucide-react";

export default async function FinanzenPage() {
  const user = await requireUser();
  const financeOwnerships=new Set((await additionalOwnedIds("finance",user.id)).map(r=>r.id));

  const boards = await sortByUserFinanceBoardOrder(
    user.id,
    await getAccessibleFinanceBoards(user),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold text-primary">Finanzübersichten</h1>
      </div>

      {boards.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Landmark}
            title="Noch keine Finanzübersicht."
            description="Finanzübersichten werden von Administrationskonten im Admin-Panel angelegt und freigegeben."
          />
        </div>
      ) : (
        <>
          <p className="text-xs text-muted">
            Tipp: Kacheln am Griff ziehen, um deine Reihenfolge festzulegen.
          </p>
          <SortableBoardGrid
            hrefBase="/finanzen/"
            action={reorderFinanceBoardsAction}
            boards={boards.map((fb) => ({
              id: fb.id,
              name: fb.name,
              description: fb.description,
              isOwner: fb.ownerId === user.id || financeOwnerships.has(fb.id),
            }))}
          />
        </>
      )}
    </div>
  );
}
