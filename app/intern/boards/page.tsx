// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { additionalOwnedIds } from "@/lib/board-ownership";
import Link from "next/link";
import { Columns3, Plus } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";
import { getAccessibleBoards } from "@/lib/authz";
import { sortByUserBoardOrder } from "@/lib/board-order";
import { SortableBoardGrid } from "@/components/SortableBoardGrid";
import { reorderBoardsAction } from "../actions";

export const metadata = { title: "Boards — Orlina" };

export default async function BoardsPage() {
  const user = await requireUser();
  const boardOwnerships=new Set((await additionalOwnedIds("board",user.id)).map(r=>r.id));

  const boards = await sortByUserBoardOrder(
    user.id,
    await getAccessibleBoards(user),
  );

  return (
    <div className="mx-auto max-w-wide">
      <PageHeader
        title="Deine Boards"
        description="Alle Kanban-Boards, auf die du Zugriff hast. Ziehe Kacheln am Griff, um deine Reihenfolge festzulegen."
        actions={
          <Link href="/intern/board/neu" className="btn-primary">
            <Icon icon={Plus} />
            Neues Board
          </Link>
        }
      />

      {boards.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Columns3}
            title="Du hast noch keine Boards."
            description="Erstelle ein eigenes Board oder lass dir eines freigeben."
            action={<Link href="/intern/board/neu" className="btn-primary"><Icon icon={Plus} />Neues Board</Link>}
          />
        </div>
      ) : (
        <SortableBoardGrid
          hrefBase="/intern/board/"
          action={reorderBoardsAction}
          boards={boards.map((b) => ({
            id: b.id,
            name: b.name,
            description: b.description,
            isOwner: b.ownerId === user.id || boardOwnerships.has(b.id),
            isSystemBoard: b.inventoryBoardId != null,
          }))}
        />
      )}
    </div>
  );
}
