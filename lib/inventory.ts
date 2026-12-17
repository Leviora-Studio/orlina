// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { isDbId } from "@/lib/db-id";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { isResourceOwner, additionalOwnedIds } from "@/lib/board-ownership";
import { and, eq, inArray, or } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import {
  inventoryBoardAccess,
  inventoryBoardManagers,
  inventoryBoardFields,
  inventoryBoards,
  inventoryNumbering,
  users,
  type InventoryBoard,
  type User,
} from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { getUserGroupIds } from "@/lib/authz";
import { INVENTORY_FIELD_KEYS } from "@/lib/inventory-fields";

// Zugriffsmodell der Inventar-Boards = identisch zu den Kanban-Boards:
// admin ODER Eigentümer ODER passende Freigabe an Nutzer/Gruppe (read/write).
// Die höchste Freigabe gewinnt. Verwalten (Struktur/Freigaben/löschen) = admin ODER
// Eigentümer.

type Reader = Pick<typeof db, "select">;

/** Lesen oder explizit angeforderter Schreibzugriff auf ein Inventar-Board. */
export async function canAccessInventoryBoard(
  user: User,
  board: InventoryBoard,
  access: "read" | "write" = "read",
  reader: Reader = db,
): Promise<boolean> {
  if (!user.isActive || board.deletedAt) return false;
  if (user.role === "admin") return true;
  if (await isResourceOwner("inventory",board,user.id,reader)) return true;
  const groupIds = await getUserGroupIds(user.id, reader);
  const rows = await reader
    .select({ id: inventoryBoardAccess.id })
    .from(inventoryBoardAccess)
    .where(
      trashAnd(activeRows.inventoryBoardAccess, and(
        eq(inventoryBoardAccess.boardId, board.id),
        access === "write" ? eq(inventoryBoardAccess.accessLevel, "write") : undefined,
        or(
          eq(inventoryBoardAccess.userId, user.id),
          groupIds.length
            ? inArray(inventoryBoardAccess.groupId, groupIds)
            : undefined,
        ),
      )),
    )
    .limit(1);
  return rows.length > 0;
}

/** Verwalten (umbenennen, Felder/Nummerierung, Freigaben, löschen). */
export async function canManageInventoryBoard(
  user: User,
  board: InventoryBoard,
  reader: Reader = db,
): Promise<boolean> {
  if (!user.isActive || board.deletedAt) return false;
  return user.role === "admin" || await isResourceOwner("inventory",board,user.id,reader);
}

/** Only email rules, sharing, fields and numbering; never full management. */
export async function canConfigureInventorySettings(user: User, board: InventoryBoard, reader: Reader = db): Promise<boolean> {
  if (!user.isActive || board.deletedAt) return false;
  if (await canManageInventoryBoard(user, board, reader)) return true;
  const [delegation] = await reader.select({ userId: inventoryBoardManagers.userId }).from(inventoryBoardManagers)
    .where(and(eq(inventoryBoardManagers.boardId, board.id), eq(inventoryBoardManagers.userId, user.id))).limit(1);
  return !!delegation && await canEditInventoryBoard(user, board, reader);
}

export async function requireInventorySettingsAccess(boardId: number): Promise<{ user: User; board: InventoryBoard }> {
  const user = await requireUser();
  const board = await getInventoryBoardById(boardId);
  if (!board || !(await canConfigureInventorySettings(user, board))) notFound();
  return { user, board };
}

/** Alle Inventar-Boards, die ein Nutzer sehen darf (Admin: alle). */
export async function getAccessibleInventoryBoards(
  user: User,
): Promise<InventoryBoard[]> {
  if (!user.isActive) return [];
  if (user.role === "admin") {
    return db.select().from(inventoryBoards).where(activeRows.inventoryBoards).orderBy(inventoryBoards.name);
  }
  const groupIds = await getUserGroupIds(user.id);
  const ownerRows = await db
    .select({ id: inventoryBoards.id })
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.ownerId, user.id)));
  const userRows = await db
    .select({ id: inventoryBoardAccess.boardId })
    .from(inventoryBoardAccess)
    .where(trashAnd(activeRows.inventoryBoardAccess, eq(inventoryBoardAccess.userId, user.id)));
  const groupRows = groupIds.length
    ? await db
        .select({ id: inventoryBoardAccess.boardId })
        .from(inventoryBoardAccess)
        .where(trashAnd(activeRows.inventoryBoardAccess, inArray(inventoryBoardAccess.groupId, groupIds)))
    : [];
  const ids = Array.from(
    new Set([...ownerRows, ...await additionalOwnedIds("inventory",user.id), ...userRows, ...groupRows].map((r) => r.id)),
  );
  if (!ids.length) return [];
  return db
    .select()
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, inArray(inventoryBoards.id, ids)))
    .orderBy(inventoryBoards.name);
}

export async function getInventoryBoardById(
  boardId: number,
): Promise<InventoryBoard | undefined> {
  if (!isDbId(boardId)) return undefined;
  const rows = await db
    .select()
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, boardId)))
    .limit(1);
  return rows[0];
}

/** Guard: Login + Inventar-Board-Zugriff. 404 sonst. */
export async function requireInventoryBoardAccess(
  boardId: number,
): Promise<{ user: User; board: InventoryBoard }> {
  const user = await requireUser();
  const board = await getInventoryBoardById(boardId);
  if (!board || !(await canAccessInventoryBoard(user, board))) notFound();
  return { user, board };
}

/** Guard: Login + Inventar-Board-Verwaltungsrecht (Eigentümer/Admin). 404 sonst. */
export async function requireInventoryBoardManage(
  boardId: number,
): Promise<{ user: User; board: InventoryBoard }> {
  const user = await requireUser();
  const board = await getInventoryBoardById(boardId);
  if (!board || !(await canManageInventoryBoard(user, board))) notFound();
  return { user, board };
}

/**
 * Neues Inventar-Board anlegen (Ersteller = Eigentümer). Setzt alle Felder
 * sichtbar und legt die (deaktivierte) Nummerierung an. Gibt die ID zurück.
 */
export async function createInventoryBoard(
  ownerId: number,
  name: string,
  description: string | null,
): Promise<number> {
  return db.transaction(async (tx) => {
    const [board] = await tx
      .insert(inventoryBoards)
      .values({ name, description, ownerId })
      .returning({ id: inventoryBoards.id });

    for (let i = 0; i < INVENTORY_FIELD_KEYS.length; i++) {
      await tx.insert(inventoryBoardFields).values({
        boardId: board.id,
        fieldKey: INVENTORY_FIELD_KEYS[i],
        visible: true,
        position: i,
      });
    }
    await tx.insert(inventoryNumbering).values({ boardId: board.id });
    return board.id;
  });
}

/** Effective write access: owner/admin or any matching write grant. */
export async function canEditInventoryBoard(user: User, board: InventoryBoard, reader: Reader = db): Promise<boolean> {
  return canAccessInventoryBoard(user, board, "write", reader);
}

export class InventoryForbiddenError extends Error {}

/**
 * Liest Person und Inventar in einer schreibenden Transaktion neu (FOR SHARE) und prüft das
 * Schreibrecht live: Eine Deaktivierung oder entzogene Freigabe während langsamer Vorarbeit
 * (PDF bearbeiten/signieren) wird nicht mit dem Sitzungsstand überholt.
 */
export async function lockLiveInventoryWriter(
  tx: Pick<typeof db, "select">,
  userId: number,
  boardId: number,
  sessionVersion?: number,
): Promise<{ user: User; board: InventoryBoard } | null> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
  const [board] = await tx.select().from(inventoryBoards).where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, boardId))).for("share");
  if (!user?.isActive || user.isSystem || (sessionVersion !== undefined && user.sessionVersion !== sessionVersion) || !board || !(await canEditInventoryBoard(user, board, tx))) return null;
  return { user, board };
}
