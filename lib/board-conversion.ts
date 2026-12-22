// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Einmalige Umwandlung alter Boards in Antragsboards (Migration 0139). Boards aus der Zeit
// vor den Boardtypen (Migration 0101, `attachment_fields IS NULL`) waren normale Boards, auch
// wenn sie als Antragsboard dienten. Erst als Antragsboard lassen sie sich einem
// Haushaltsjahr zuordnen, sperren und archivieren und ihre Karten ins Folgejahr übertragen.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { typedConfirmationError } from "@/lib/confirmation";
import { APPLICATION_BOARD_CARD_FIELD_KEYS } from "@/lib/constants";
import { db } from "@/lib/db";
import { boardCardFields, boards, users, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";

export class BoardConversionError extends Error {}
export const CONVERT_BOARD_WORD = "UMWANDELN";

const convertible = and(activeRows.boards, eq(boards.isApplicationBoard, false), isNull(boards.attachmentFields), isNull(boards.inventoryBoardId), isNull(boards.closedAt));

/** Alte Boards, die noch umgewandelt werden können. */
export async function listConvertibleBoards(): Promise<{ id: number; name: string }[]> {
  return db.select({ id: boards.id, name: boards.name }).from(boards).where(convertible).orderBy(asc(boards.name), asc(boards.id));
}

/**
 * Macht aus einem alten Board dauerhaft ein Antragsboard. Karten, Spalten, Freigaben,
 * Dateien und gespeicherte Beträge bleiben unverändert; nur die auf Antragsboards festen
 * Kartenfelder werden aktiviert (wie Migration 0123). Pflichtspalten werden bewusst nicht
 * geraten, sondern danach in den Board-Einstellungen zugeordnet.
 */
export async function convertLegacyBoard(user: User, boardId: number, confirmation: unknown): Promise<void> {
  const typed = typedConfirmationError(confirmation, CONVERT_BOARD_WORD);
  if (typed) throw new BoardConversionError(typed.error);
  if (!Number.isSafeInteger(boardId) || boardId < 1 || boardId > 2147483647) throw new BoardConversionError("Ungültiges Board.");
  await db.transaction(async tx => {
    const [admin] = await tx.select({ role: users.role, isActive: users.isActive }).from(users).where(eq(users.id, user.id)).for("share");
    if (!admin?.isActive || admin.role !== "admin") throw new BoardConversionError("Nur Administrationskonten dürfen Boards umwandeln.");
    const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId))).for("update");
    if (!board) throw new BoardConversionError("Das Board ist nicht verfügbar.");
    if (board.isApplicationBoard) throw new BoardConversionError("Dieses Board ist bereits ein Antragsboard.");
    if (board.inventoryBoardId != null) throw new BoardConversionError("Leihvorgangsboards können nicht umgewandelt werden.");
    if (board.attachmentFields != null) throw new BoardConversionError("Nur Boards aus der Zeit vor den Boardtypen können umgewandelt werden. Bitte ein neues Antragsboard anlegen.");
    await tx.execute(sql`select set_config('orlina.board_convert', ${String(boardId)}, true)`);
    await tx.update(boards).set({ isApplicationBoard: true }).where(eq(boards.id, boardId));
    await tx.execute(sql`select set_config('orlina.board_convert', '', true)`);
    const [{ last }] = await tx.select({ last: sql<number>`coalesce(max(${boardCardFields.position}), 0)::int` }).from(boardCardFields).where(eq(boardCardFields.boardId, boardId));
    await tx.insert(boardCardFields)
      .values(APPLICATION_BOARD_CARD_FIELD_KEYS.map((fieldKey, index) => ({ boardId, fieldKey, visible: true, position: last + index + 1 })))
      .onConflictDoUpdate({ target: [boardCardFields.boardId, boardCardFields.fieldKey], set: { visible: true } });
  });
}
