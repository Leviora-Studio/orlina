// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { Undo2 } from "lucide-react";
import { BackLink } from "@/components/ui/BackLink";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import Link from "next/link";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardStatuses, cards } from "@/lib/db/schema";
import { canEditBoard, requireBoardAccess } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { maskHiddenCardFields } from "@/lib/card-field-projection";
import { SubmitButton } from "@/components/SubmitButton";
import { restoreCardAction } from "./actions";

export default async function BoardArchivePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const boardId = Number(id);
  const { user, board } = await requireBoardAccess(boardId);

  const canEdit = await canEditBoard(user, board);
  const visible = await getVisibleFieldKeys(board.id);
  const rows = (await db
    .select({
      id: cards.id,
      number: cards.number,
      title: cards.title,
      applicant: cards.applicant,
      archivedAt: cards.archivedAt,
      statusName: boardStatuses.name,
    })
    .from(cards)
    .leftJoin(boardStatuses, trashAnd(activeRows.boardStatuses, eq(boardStatuses.id, cards.statusId)))
    .where(trashAnd(activeRows.cards, and(eq(cards.boardId, boardId), isNotNull(cards.archivedAt))))
    .orderBy(desc(cards.archivedAt))).map(row => maskHiddenCardFields(row, visible));

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2">
      <div>
        <BackLink href={`/intern/board/${boardId}`}>Zurück zum Board</BackLink>
        <h1 className="text-2xl font-bold text-primary">Archiv: {board.name}</h1>
        <p className="text-sm text-slate-500">
          Erledigte Karten aus der Done-Spalte. Sie sind ausgeblendet, aber nicht
          gelöscht — über „Zurückholen" landen sie wieder auf dem Board.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="card px-6 py-12 text-center text-sm text-muted">
          Noch keine archivierten Karten.
        </div>
      ) : (
        <div className="space-y-2">
          {rows.map((c) => (
            <div
              key={c.id}
              className="flex items-center justify-between gap-3 rounded-md border border-slate-200 bg-white px-4 py-3"
            >
              <div className="min-w-0">
                <Link
                  href={`/intern/card/${c.id}`}
                  className="font-medium text-slate-800 hover:text-brand-600"
                >
                  {c.number ? (
                    <span className="text-muted">{c.number} · </span>
                  ) : null}
                  {c.title}
                </Link>
                <p className="text-xs text-slate-500">
                  {c.applicant ? `${c.applicant} · ` : ""}
                  aus „{c.statusName ?? "?"}" · archiviert{" "}
                  {c.archivedAt
                    ? new Date(c.archivedAt).toLocaleString("de-DE", {
                        day: "2-digit",
                        month: "2-digit",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : ""}
                </p>
              </div>
              {canEdit && <form action={restoreCardAction.bind(null, boardId, c.id)}>
                <SubmitButton className="btn-secondary btn-sm shrink-0">
                  <Icon icon={Undo2} /> Zurückholen
                </SubmitButton>
              </form>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
