// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { bookedFinalStatusError } from "@/lib/card-final-status";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { boards, cards, cardActivity, boardStatuses, users } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { canMoveBoardCard, canEditBoard, getBoardById, lockLiveBoardWriter } from "@/lib/authz";
import { createBoardFromTemplate } from "@/lib/boards";
import { generateToken, isTokenConflict } from "@/lib/token";
import { maybeArchive } from "@/lib/archive";
import { logActivity } from "@/lib/activity";
import { assignCardNumberTx } from "@/lib/numbering";
import { applyStatusTriggerAssignments } from "@/lib/trigger-assignments";
import { loanCardMoveError, syncLoanFromCard } from "@/lib/inventory-loans";
import { doneSinceForStatus } from "@/lib/done-archive";
import { isDbId } from "@/lib/db-id";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";

export type State = { error?: string; success?: string };

/** Obergrenze für übermittelte Karten-Reihenfolgen (Schutz vor überlangen Arrays). */
const MAX_ORDERED_IDS = 5000;

const boardSchema = z.object({
  name: z.string().min(1, "Bitte einen Board-Namen angeben.").max(120),
  description: z.string().max(500).optional(),
});

export async function createBoardAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireUser();
  // Eingangsbereinigung wie bei den übrigen freien Texten (NUL lehnt PostgreSQL ab).
  const parsed = boardSchema.safeParse({
    name: sanitizeSingleLine(formData.get("name")),
    description: sanitizeMultiLine(formData.get("description")) || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  // Manipulierte Vorlagen-IDs (Bruch, Überlauf) ergäben sonst einen pg-Fehler/500.
  const rawTemplateId = formData.get("templateId");
  const templateId = typeof rawTemplateId === "string" && /^\d+$/.test(rawTemplateId) && isDbId(Number(rawTemplateId)) ? Number(rawTemplateId) : null;
  const boardId = await createBoardFromTemplate(
    user.id,
    parsed.data.name,
    parsed.data.description ?? null,
    templateId,
  );
  redirect(`/intern/board/${boardId}`);
}

/**
 * Karte verschieben/sortieren (Drag&Drop).
 * `orderedIds` = gewünschte Reihenfolge der Karten-IDs in der Zielspalte
 * (inkl. der bewegten Karte). Fehlende Karten der Spalte werden hinten
 * angehängt, sodass durch Filter ausgeblendete Karten nicht verloren gehen.
 */
export async function moveCardAction(
  cardId: number,
  statusId: number,
  orderedIds: number[],
): Promise<void> {
  const user = await requireUser();
  if (!isDbId(cardId) || !isDbId(statusId)) return;
  // Reihenfolge nur aus eindeutigen, gültigen IDs; eine Spalte hat nie mehr Karten als das Limit.
  if (!Array.isArray(orderedIds) || orderedIds.length > MAX_ORDERED_IDS) throw new Error("Ungültige Reihenfolge.");
  const requested = [...new Set(orderedIds.filter(isDbId))];
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  const board = card ? await getBoardById(card.boardId) : null;
  // Fehlende, gelöschte und nicht verschiebbare Karten antworten identisch (kein Karten-ID-Existenzorakel).
  if (!card || !board || !(await canMoveBoardCard(user, board, card, statusId))) throw new Error("Dieser Statuswechsel ist nicht erlaubt.");
  // Archivierte Karten erscheinen in keiner Spalte; Wiederherstellen läuft über das Archiv
  // bzw. den Status in der Kartenansicht (sonst entstünde eine unsichtbare Karte).
  if (card.archivedAt != null) throw new Error("Diese Karte ist archiviert. Bitte zuerst aus dem Archiv wiederherstellen.");

  // Zielspalte muss zum selben Board gehören.
  const [target] = await db
    .select({ id: boardStatuses.id, name: boardStatuses.name })
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, statusId), eq(boardStatuses.boardId, card.boardId))))
    .limit(1);
  if (!target) return;

  let fullWrite = await canEditBoard(user, board);
  // Aus der gesperrten Zeile bestimmt: Ein paralleler Wechsel darf weder
  // doppelte Trigger noch einen falschen Aktivitätseintrag auslösen.
  let statusChanged = false;
  let previousStatusId = card.statusId;

  await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
    // Person und Board live (FOR SHARE): Deaktivierung, Herabstufung, entzogene Freigaben oder ein
    // inzwischen gesperrtes Board wirken auch auf eine bereits laufende Anfrage.
    const [liveUser] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    const [liveBoard] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, board.id))).for("share");
    if (!fresh || !liveUser?.isActive || liveUser.isSystem || liveUser.sessionVersion !== user.sessionVersion || !liveBoard || !(await canMoveBoardCard(liveUser, liveBoard, fresh, statusId, tx))) throw new Error("Dieser Statuswechsel ist nicht mehr erlaubt. Bitte neu laden.");
    if (fresh.archivedAt != null) throw new Error("Diese Karte ist archiviert. Bitte zuerst aus dem Archiv wiederherstellen.");
    fullWrite = await canEditBoard(liveUser, liveBoard, tx);
    if (!fullWrite && fresh.statusId !== card.statusId) throw new Error("Die Karte wurde zwischenzeitlich verschoben. Bitte neu laden.");
    previousStatusId = fresh.statusId;
    statusChanged = fresh.statusId !== statusId;
    const finalError = statusChanged ? await bookedFinalStatusError(cardId, liveBoard, statusId, tx) : null;
    if (finalError) throw new Error(finalError);
    // Leihboard: Erreicht die Karte die Ausleih-Spalte, muss der Bestand unter
    // denselben Sperren wie bei Anfragen noch frei sein (keine Überbuchung).
    const loanError = statusChanged && liveBoard.inventoryBoardId != null ? await loanCardMoveError(tx, cardId, statusId) : null;
    if (loanError) throw new Error(loanError);
    if (statusChanged) {
      await tx
        .update(cards)
        // Statuswechsel hebt die „Nachgereicht"-Markierung auf.
        .set({
          statusId,
          updatedAt: new Date(),
          ...(fresh.lockedAt ? {} : { resubmittedAt: null }),
          doneSince: doneSinceForStatus(effectiveDoneStatusId(liveBoard), statusId, fresh.doneSince),
        })
        .where(eq(cards.id, cardId));
    }
    // Aktuelle (nicht archivierte) Karten der Zielspalte.
    const inCol = await tx
      .select({ id: cards.id })
      .from(cards)
      .where(
        trashAnd(activeRows.cards, and(
          eq(cards.boardId, card.boardId),
          eq(cards.statusId, statusId),
          isNull(cards.archivedAt),
        )),
      )
      .orderBy(asc(cards.position), asc(cards.id));
    const colSet = new Set(inCol.map((r) => r.id));
    const requestedOrder = fullWrite ? requested : [...inCol.filter(row => row.id !== cardId).map(row => row.id), cardId];
    const ordered = requestedOrder.filter((id) => colSet.has(id));
    const seen = new Set(ordered);
    for (const r of inCol) if (!seen.has(r.id)) ordered.push(r.id);
    for (let i = 0; i < ordered.length; i++) {
      await tx.update(cards).set({ position: i }).where(eq(cards.id, ordered[i]));
    }
  });

  if (statusChanged) {
    const [old] = await db
      .select({ name: boardStatuses.name })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.id, previousStatusId)))
      .limit(1);
    await logActivity(
      cardId,
      user.id,
      "status",
      `${old?.name ?? "?"} → ${target.name}`,
    );

    await applyStatusTriggerAssignments(cardId, statusId);
    // Aufgabentracking: nur auf System-/Leihboards den verknüpften Vorgang aus
    // der Kartenspalte ableiten — spart auf normalen Boards Tx/Lock/Query.
    if (board.inventoryBoardId != null) {
      await syncLoanFromCard(cardId, statusId);
    }
    await maybeArchive(cardId);
  }
  revalidatePath(`/intern/board/${card.boardId}`);
}

/** Legt sofort eine leere Karte ("Neue Karte") in der ersten Spalte an und gibt die ID zurück. */
export async function createBlankCardAction(
  boardId: number,
): Promise<{ id?: number; error?: string }> {
  const user = await requireUser();
  if (!isDbId(boardId)) return { error: "Kein Zugriff auf dieses Board." };
  const board = await getBoardById(boardId);
  if (!board || !(await canEditBoard(user, board))) {
    return { error: "Kein Zugriff auf dieses Board." };
  }
  // Leih-Systemboards tragen nur Tracking-Karten der Leihvorgänge (wie REST POST /boards/{id}/cards).
  if (board.inventoryBoardId != null) return { error: "Leihvorgänge entstehen über das Inventar." };
  const [firstStatus] = await db
    .select({ id: boardStatuses.id })
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, boardId)))
    .orderBy(asc(boardStatuses.position))
    .limit(1);
  if (!firstStatus) return { error: "Board hat keine Spalten." };

  let newId: number | undefined;
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        newId = await db.transaction(async (tx) => {
          // Live (FOR SHARE): kein Anlegen nach Deaktivierung, Sitzungswiderruf, entzogener Freigabe oder Jahresabschluss.
          const live = await lockLiveBoardWriter(tx, user.id, boardId, boardId, user.sessionVersion);
          if (!live || live.board.inventoryBoardId != null) throw new Error("write-revoked");
          const [liveFirstStatus] = await tx
            .select({ id: boardStatuses.id })
            .from(boardStatuses)
            .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, live.board.id)))
            .orderBy(asc(boardStatuses.position))
            .limit(1);
          if (!liveFirstStatus) throw new Error("no-status");
          const [liveMaxRow] = await tx
            .select({ m: sql<number>`coalesce(max(${cards.position}), -1)` })
            .from(cards)
            .where(trashAnd(activeRows.cards, and(eq(cards.boardId, live.board.id), eq(cards.statusId, liveFirstStatus.id))));
          const livePosition = (liveMaxRow?.m ?? -1) + 1;
          const [c] = await tx
            .insert(cards)
            .values({
              boardId: live.board.id,
              statusId: liveFirstStatus.id,
              title: "Neue Karte",
              applicant: "",
              token: generateToken(),
              creatorUserId: live.user.id,
              accountId: live.board.defaultAccountId ?? null,
              position: livePosition,
              doneSince: doneSinceForStatus(effectiveDoneStatusId(live.board), liveFirstStatus.id, null),
            })
            .returning({ id: cards.id });
          await tx.insert(cardActivity).values({
            cardId: c.id,
            userId: live.user.id,
            type: "created",
            detail: "Karte erstellt",
          });
          return c.id;
        });
        break;
      } catch (e) {
        if (isTokenConflict(e) && attempt < 5) continue;
        throw e;
      }
    }
  } catch {
    return { error: "Karte konnte nicht angelegt werden. Bitte erneut versuchen." };
  }
  revalidatePath(`/intern/board/${boardId}`);
  return { id: newId! };
}

/**
 * Wird beim Behalten einer neuen Karte aufgerufen (Fertig/Schließen, NICHT
 * beim Verwerfen). Vergibt die Antragsnummer, falls für das Board aktiviert
 * und noch keine gesetzt ist — so verbraucht Verwerfen nie eine Nummer.
 */
export async function finalizeNewCardAction(cardId: number): Promise<void> {
  const user = await requireUser();
  if (!isDbId(cardId)) return;
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  if (!card) return;
  const board = await getBoardById(card.boardId);
  // Leih-Systemboards: Tracking-Karten werden über das Inventar verwaltet.
  if (!board || board.inventoryBoardId != null || !(await canEditBoard(user, board)) || card.lockedAt) return;
  await db.transaction(async (tx) => {
    const [fresh] = await tx.select({ boardId: cards.boardId, lockedAt: cards.lockedAt }).from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
    // Gesperrte Karten behalten ihre (fehlende) Nummer; der Sperr-Trigger wiese die Vergabe sonst mit einem 500 ab.
    if (!fresh || fresh.lockedAt || !(await lockLiveBoardWriter(tx, user.id, fresh.boardId, board.id, user.sessionVersion))) return;
    await assignCardNumberTx(tx, board.id, cardId);
  });
  revalidatePath(`/intern/board/${card.boardId}`);
  revalidatePath(`/intern/card/${cardId}`);
}
