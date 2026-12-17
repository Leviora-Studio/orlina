// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { revalidatePath } from "next/cache";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardStatuses, cardActivity, cards } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditBoard, getBoardById, lockLiveBoardWriter } from "@/lib/authz";
import { doneSinceForStatus } from "@/lib/done-archive";

const isDbId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 2147483647;

/** Holt eine archivierte Karte zurück aufs Board (erste Spalte, ans Ende). */
export async function restoreCardAction(
  boardId: number,
  cardId: number,
): Promise<void> {
  const user = await requireUser();
  if (!isDbId(boardId) || !isDbId(cardId)) return;
  const board = await getBoardById(boardId);
  // Nur normale Boards: Leihkarten folgen dem Inventar, Antragsboards nutzen keinen Done-Sweep.
  if (!board || board.isApplicationBoard || board.inventoryBoardId != null || !(await canEditBoard(user, board))) return;

  await db.transaction(async (tx) => {
    const live = await lockLiveBoardWriter(tx, user.id, boardId, boardId, user.sessionVersion);
    if (!live || live.board.isApplicationBoard || live.board.inventoryBoardId != null) return;
    // Nur tatsächlich archivierte, ungesperrte Karten; die Sperre verhindert parallele Doppel-Wiederherstellung.
    const [card] = await tx
      .select({ id: cards.id, statusId: cards.statusId })
      .from(cards)
      .where(trashAnd(activeRows.cards, and(eq(cards.id, cardId), eq(cards.boardId, live.board.id), isNotNull(cards.archivedAt), isNull(cards.lockedAt))))
      .for("update");
    if (!card) return;

    const [first] = await tx
      .select({ id: boardStatuses.id, name: boardStatuses.name })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, live.board.id)))
      .orderBy(asc(boardStatuses.position))
      .limit(1);
    if (!first) return;
    const [previous] = await tx
      .select({ name: boardStatuses.name })
      .from(boardStatuses)
      .where(eq(boardStatuses.id, card.statusId));

    const [maxRow] = await tx
      .select({ m: sql<number>`coalesce(max(${cards.position}), -1)` })
      .from(cards)
      .where(
        trashAnd(activeRows.cards, and(
          eq(cards.boardId, live.board.id),
          eq(cards.statusId, first.id),
          isNull(cards.archivedAt),
        )),
      );
    const position = (maxRow?.m ?? -1) + 1;

    await tx
      .update(cards)
      .set({
        archivedAt: null,
        statusId: first.id,
        position,
        doneSince: doneSinceForStatus(effectiveDoneStatusId(live.board), first.id, null),
        updatedAt: new Date(),
      })
      .where(and(eq(cards.id, card.id), isNotNull(cards.archivedAt), isNull(cards.lockedAt)));
    await tx.insert(cardActivity).values({
      cardId: card.id,
      userId: live.user.id,
      type: "status",
      detail: card.statusId === first.id
        ? `Aus dem Archiv wiederhergestellt (${first.name})`
        : `Aus dem Archiv wiederhergestellt: ${previous?.name ?? "unbekannte Spalte"} → ${first.name}`,
    });
  });

  revalidatePath(`/intern/board/${boardId}/archiv`);
  revalidatePath(`/intern/board/${boardId}`);
}
