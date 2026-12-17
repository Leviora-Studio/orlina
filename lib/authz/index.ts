// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { isResourceOwner, additionalOwnedIds, resourceOwners } from "@/lib/board-ownership";
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import {
  boardAccess,
  boardManagers,
  boardOfficeRoles,
  boardOfficeStatuses,
  boardStatuses,
  type Card,
  boards,
  inventoryBoardAccess,
  inventoryBoards,
  userGroups,
  users,
  type Board,
  type User,
} from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { archivedFiscalYearIds, isArchiveReader, isFiscalYearArchived } from "@/lib/archive-access";

type Reader = Pick<typeof db, "select">;

/** Gruppen-IDs eines Nutzers. */
export async function getUserGroupIds(userId: number, reader: Reader = db): Promise<number[]> {
  const rows = await reader
    .select({ groupId: userGroups.groupId })
    .from(userGroups)
    .where(trashAnd(activeRows.userGroups, eq(userGroups.userId, userId)));
  return rows.map((r) => r.groupId);
}

/**
 * Zugriff auf ein Inventar-Board (Eigentümer ODER Freigabe an Nutzer/Gruppe).
 * Hier inline gehalten, damit die Zugriffslogik der Leihvorgang-System-Boards
 * das Inventar spiegelt, ohne Import-Zyklus mit lib/inventory.
 */
async function canAccessInventoryBoardById(
  user: User,
  inventoryBoardId: number,
  access: "read" | "write",
  reader: Reader = db,
): Promise<boolean> {
  const [inv] = await reader
    .select({ ownerId: inventoryBoards.ownerId })
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryBoardId)))
    .limit(1);
  if (!inv) return false;
  if (await isResourceOwner("inventory",{id:inventoryBoardId,ownerId:inv.ownerId},user.id,reader)) return true;
  const groupIds = await getUserGroupIds(user.id, reader);
  const rows = await reader
    .select({ id: inventoryBoardAccess.id })
    .from(inventoryBoardAccess)
    .where(
      trashAnd(activeRows.inventoryBoardAccess, and(
        eq(inventoryBoardAccess.boardId, inventoryBoardId),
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

/**
 * Lesen (Standard) oder Schreiben bei explizit angeforderter write-Freigabe:
 * admin ODER Eigentümer ODER Freigabe an Nutzer ODER an eine seiner Gruppen.
 */
export async function canAccessBoard(
  user: User,
  board: Board,
  access: "read" | "write" = "read",
  reader: Reader = db,
): Promise<boolean> {
  if (!user.isActive || board.deletedAt) return false;
  // Archivierte Haushaltsjahre: nur lesend und ausschließlich über die Archiv-Freigabe.
  if (board.fiscalYearId != null && await isFiscalYearArchived(board.fiscalYearId, reader)) return access === "read" && await isArchiveReader(user, reader);
  // Gesperrte Boards sind für alle, auch Admins, nur noch lesbar.
  if (access === "write" && board.closedAt) return false;
  if (user.role === "admin") return true;
  // System-Board (Leihvorgänge): Zugriff spiegelt das verknüpfte Inventar.
  if (board.inventoryBoardId != null) {
    return canAccessInventoryBoardById(user, board.inventoryBoardId, access, reader);
  }
  if (await isResourceOwner("board",board,user.id,reader)) return true;

  const groupIds = await getUserGroupIds(user.id, reader);
  const rows = await reader
    .select({ id: boardAccess.id })
    .from(boardAccess)
    .where(
      trashAnd(activeRows.boardAccess, and(
        eq(boardAccess.boardId, board.id),
        access === "write" ? eq(boardAccess.accessLevel, "write") : undefined,
        or(
          eq(boardAccess.userId, user.id),
          groupIds.length ? inArray(boardAccess.groupId, groupIds) : undefined,
        ),
      )),
    )
    .limit(1);
  return rows.length > 0;
}

/** Verwalten (umbenennen, Stati, Freigaben, Nextcloud, löschen): admin ODER Eigentümer. */
export async function canManageBoard(user: User, board: Board, reader: Reader = db): Promise<boolean> {
  if (!user.isActive || board.deletedAt || board.closedAt) return false;
  if(user.role==="admin")return true;
  if(board.inventoryBoardId!=null){const [inv]=await reader.select().from(inventoryBoards).where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id,board.inventoryBoardId)));return !!inv&&await isResourceOwner("inventory",inv,user.id,reader);}
  return isResourceOwner("board",board,user.id,reader);
}

/** Only the explicitly delegated settings, never ownership/full management. */
export async function canConfigureBoardSettings(user: User, board: Board, reader: Reader = db): Promise<boolean> {
  if (board.inventoryBoardId != null || !user.isActive) return false;
  if (await canManageBoard(user, board, reader)) return true;
  const [delegation] = await reader.select({ userId: boardManagers.userId }).from(boardManagers)
    .where(and(eq(boardManagers.boardId, board.id), eq(boardManagers.userId, user.id))).limit(1);
  return !!delegation && await canEditBoard(user, board, reader);
}

/** Session-only guard for the limited set of delegable board settings. */
export async function requireBoardSettingsAccess(boardId: number): Promise<{ user: User; board: Board }> {
  const user = await requireUser();
  const board = await getBoardById(boardId);
  if (!board || !(await canConfigureBoardSettings(user, board))) notFound();
  return { user, board };
}

/** Alle Boards, die ein Nutzer sehen darf (Admin: alle) — ohne archivierte Haushaltsjahre (diese stehen im Archiv). */
export async function getAccessibleBoards(user: User): Promise<Board[]> {
  const archived = await archivedFiscalYearIds();
  return (await accessibleBoardsIncludingArchived(user)).filter((board) => board.fiscalYearId == null || !archived.has(board.fiscalYearId));
}

async function accessibleBoardsIncludingArchived(user: User): Promise<Board[]> {
  if (!user.isActive) return [];
  if (user.role === "admin") {
    return db.select().from(boards).where(activeRows.boards).orderBy(boards.name);
  }

  const groupIds = await getUserGroupIds(user.id);
  const ownerRows = await db
    .select({ id: boards.id })
    .from(boards)
    .where(trashAnd(activeRows.boards, eq(boards.ownerId, user.id)));
  const userRows = await db
    .select({ id: boardAccess.boardId })
    .from(boardAccess)
    .where(trashAnd(activeRows.boardAccess, eq(boardAccess.userId, user.id)));
  const groupRows = groupIds.length
    ? await db
        .select({ id: boardAccess.boardId })
        .from(boardAccess)
        .where(trashAnd(activeRows.boardAccess, inArray(boardAccess.groupId, groupIds)))
    : [];

  // System-Boards (Leihvorgänge): über die zugänglichen Inventare einbeziehen,
  // damit Freigaben identisch zum Inventar wirken.
  const invOwner = await db
    .select({ id: inventoryBoards.id })
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.ownerId, user.id)));
  const invUser = await db
    .select({ id: inventoryBoardAccess.boardId })
    .from(inventoryBoardAccess)
    .where(trashAnd(activeRows.inventoryBoardAccess, eq(inventoryBoardAccess.userId, user.id)));
  const invGroup = groupIds.length
    ? await db
        .select({ id: inventoryBoardAccess.boardId })
        .from(inventoryBoardAccess)
        .where(trashAnd(activeRows.inventoryBoardAccess, inArray(inventoryBoardAccess.groupId, groupIds)))
    : [];
  const invIds = Array.from(
    new Set([...invOwner, ...await additionalOwnedIds("inventory",user.id), ...invUser, ...invGroup].map((r) => r.id)),
  );
  const sysRows = invIds.length
    ? await db
        .select({ id: boards.id })
        .from(boards)
        .where(trashAnd(activeRows.boards, inArray(boards.inventoryBoardId, invIds)))
    : [];

  const ids = Array.from(
    new Set(
      [...ownerRows, ...await additionalOwnedIds("board",user.id), ...userRows, ...groupRows, ...sysRows].map((r) => r.id),
    ),
  );
  if (!ids.length) return [];
  return db
    .select()
    .from(boards)
    // System boards inherit inventory rights exclusively. Ignore stale normal
    // grants/owners even when they contributed an ID to the candidate set.
    .where(trashAnd(activeRows.boards, and(inArray(boards.id, ids), or(isNull(boards.inventoryBoardId), invIds.length ? inArray(boards.inventoryBoardId, invIds) : undefined))))
    .orderBy(boards.name);
}

export async function getBoardById(boardId: number, reader: Reader = db): Promise<Board | undefined> {
  if (
    !Number.isSafeInteger(boardId) ||
    boardId < 1 ||
    boardId > 2_147_483_647
  ) {
    return undefined;
  }
  const rows = await reader
    .select()
    .from(boards)
    .where(trashAnd(activeRows.boards, eq(boards.id, boardId)))
    .limit(1);
  return rows[0];
}

/** Alle aktiven Nutzer mit Zugriff auf das Board (Eigentümer + Admins + Freigaben + Gruppenmitglieder). */
export async function getBoardMemberUsers(
  board: Board,
): Promise<
  { id: number; username: string; name: string | null; avatarPath: string | null }[]
> {
  const adminRows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true)));

  // System-Board (Leihvorgänge): Mitglieder = Mitglieder des Inventars.
  let directRows: { id: number | null }[];
  let groupMemberRows: { id: number }[];
  if (board.inventoryBoardId != null) {
    const invId = board.inventoryBoardId;
    directRows = await db
      .select({ id: inventoryBoardAccess.userId })
      .from(inventoryBoardAccess)
      .where(
        trashAnd(activeRows.inventoryBoardAccess, and(
          eq(inventoryBoardAccess.boardId, invId),
          isNotNull(inventoryBoardAccess.userId),
        )),
      );
    groupMemberRows = await db
      .select({ id: userGroups.userId })
      .from(userGroups)
      .innerJoin(
        inventoryBoardAccess,
        trashAnd(activeRows.inventoryBoardAccess, eq(inventoryBoardAccess.groupId, userGroups.groupId)),
      )
      .where(trashAnd(activeRows.userGroups, eq(inventoryBoardAccess.boardId, invId)));
  } else {
    directRows = await db
      .select({ id: boardAccess.userId })
      .from(boardAccess)
      .where(
        trashAnd(activeRows.boardAccess, and(eq(boardAccess.boardId, board.id), isNotNull(boardAccess.userId))),
      );
    groupMemberRows = await db
      .select({ id: userGroups.userId })
      .from(userGroups)
      .innerJoin(boardAccess, trashAnd(activeRows.boardAccess, eq(boardAccess.groupId, userGroups.groupId)))
      .where(trashAnd(activeRows.userGroups, eq(boardAccess.boardId, board.id)));
  }

  const ids = Array.from(
    new Set<number>([
      ...((await resourceOwners(board.inventoryBoardId!=null?"inventory":"board",board.inventoryBoardId??board.id)).map(o=>o.id)),
      ...adminRows.map((r) => r.id),
      ...directRows.map((r) => r.id as number),
      ...groupMemberRows.map((r) => r.id),
    ]),
  );
  if (!ids.length) return [];
  return db
    .select({
      id: users.id,
      username: users.username,
      name: users.name,
      avatarPath: users.avatarPath,
    })
    .from(users)
    .where(and(inArray(users.id, ids), eq(users.isActive, true)))
    .orderBy(users.username);
}

/** Guard: Login + Board-Zugriff. 404 sonst. */
export async function requireBoardAccess(
  boardId: number,
): Promise<{ user: User; board: Board }> {
  const user = await requireUser();
  const board = await getBoardById(boardId);
  if (!board || !(await canAccessBoard(user, board))) notFound();
  return { user, board };
}

/** Guard: Login + Board-Verwaltungsrecht (Eigentümer/Admin). 404 sonst. */
export async function requireBoardManage(
  boardId: number,
): Promise<{ user: User; board: Board }> {
  const user = await requireUser();
  const board = await getBoardById(boardId);
  if (!board || !(await canManageBoard(user, board))) notFound();
  // System-Boards (Leihvorgänge) haben KEINE normalen Board-Einstellungen — sie
  // werden über /intern/inventar/{id}/einstellungen verwaltet. Serverseitig hart
  // abweisen (nicht nur die Seite umleiten), damit Done-Spalte/Archiv-Trigger/
  // Nextcloud nie auf einem Leihboard scharfgeschaltet werden können (sonst
  // würde der Done-Sweep bzw. die Archivierung Leihkarten wegräumen).
  if (board.inventoryBoardId != null) notFound();
  return { user, board };
}

/** Effective write access: owner/admin or any matching write grant. */
export async function canEditBoard(user: User, board: Board, reader: Reader = db): Promise<boolean> {
  return canAccessBoard(user, board, "write", reader);
}

type MoveDb = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Re-reads person and board inside a writing transaction (both FOR SHARE) and checks the
 * live write permission. A deactivation, demotion, revoked session/grant, closed/trashed board
 * or a card moved to another board in the meantime (`expectedBoardId`) yields null.
 */
export async function lockLiveBoardWriter(
  tx: MoveDb,
  userId: number,
  boardId: number,
  expectedBoardId?: number,
  sessionVersion?: number,
): Promise<{ user: User; board: Board } | null> {
  if (expectedBoardId != null && boardId !== expectedBoardId) return null;
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
  const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId))).for("share");
  if (
    !user?.isActive ||
    user.isSystem ||
    (sessionVersion !== undefined && user.sessionVersion !== sessionVersion) ||
    !board ||
    !(await canEditBoard(user, board, tx))
  ) return null;
  return { user, board };
}

/**
 * Wie lockLiveBoardWriter, aber für vollständige Verwaltung: Person (FOR SHARE) und Board
 * (FOR UPDATE) werden in der schreibenden Transaktion neu gelesen.
 */
export async function lockLiveBoardManager(
  tx: MoveDb,
  userId: number,
  boardId: number,
  sessionVersion?: number,
): Promise<{ user: User; board: Board } | null> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
  const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId))).for("update");
  if (
    !user?.isActive ||
    user.isSystem ||
    (sessionVersion !== undefined && user.sessionVersion !== sessionVersion) ||
    !board ||
    board.inventoryBoardId != null ||
    !(await canManageBoard(user, board, tx))
  ) return null;
  return { user, board };
}

/**
 * Wie lockLiveBoardManager, aber für die delegierbaren Board-Einstellungen (`canConfigureBoardSettings`).
 */
export async function lockLiveBoardSettings(
  tx: MoveDb,
  userId: number,
  boardId: number,
  sessionVersion?: number,
): Promise<{ user: User; board: Board } | null> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
  const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId))).for("update");
  if (
    !user?.isActive ||
    user.isSystem ||
    (sessionVersion !== undefined && user.sessionVersion !== sessionVersion) ||
    !board ||
    board.inventoryBoardId != null ||
    !(await canConfigureBoardSettings(user, board, tx))
  ) return null;
  return { user, board };
}

/**
 * Liest die handelnde Person in der schreibenden Transaktion neu (FOR SHARE): Eine
 * Herabstufung, Deaktivierung oder beendete Sitzung während langsamer Vorarbeit wird nicht überholt.
 */
export async function isLiveAdmin(tx: MoveDb, userId: number, sessionVersion?: number): Promise<boolean> {
  const [live] = await tx
    .select({ role: users.role, isActive: users.isActive, isSystem: users.isSystem, sessionVersion: users.sessionVersion })
    .from(users)
    .where(eq(users.id, userId))
    .for("share");
  return (
    !!live?.isActive &&
    !live.isSystem &&
    live.role === "admin" &&
    (sessionVersion === undefined || live.sessionVersion === sessionVersion)
  );
}

/** Wie isLiveAdmin, aber für Admin oder Template-Verwalter. */
export async function isLiveTemplateManager(tx: MoveDb, userId: number, sessionVersion?: number): Promise<boolean> {
  const [live] = await tx
    .select({ role: users.role, isActive: users.isActive, isSystem: users.isSystem, sessionVersion: users.sessionVersion })
    .from(users)
    .where(eq(users.id, userId))
    .for("share");
  return (
    !!live?.isActive &&
    !live.isSystem &&
    (live.role === "admin" || live.role === "template_manager") &&
    (sessionVersion === undefined || live.sessionVersion === sessionVersion)
  );
}

/** Office rules never grant read access and never restrict stronger write grants. */
export async function getOfficeMoveRules(user: User, board: Board, connection: MoveDb = db): Promise<import("@/lib/board-move-policy").OfficeMoveRules | null> {
  if (board.inventoryBoardId != null) return null;
  const [role] = await connection.select().from(boardOfficeRoles).where(and(eq(boardOfficeRoles.boardId, board.id), eq(boardOfficeRoles.enabled, true), eq(boardOfficeRoles.userId, user.id))).limit(1);
  if (!role) return null;
  const rows = await connection.select().from(boardOfficeStatuses).where(eq(boardOfficeStatuses.boardId, board.id));
  return { sourceStatusIds: rows.filter(row => row.direction === "source").map(row => row.statusId), targetStatusIds: rows.filter(row => row.direction === "target").map(row => row.statusId) };
}

/** Check the current source while holding the card lock for restricted moves. */
export async function canMoveBoardCard(user: User, board: Board, card: Pick<Card, "boardId" | "statusId" | "archivedAt">, targetStatusId: number, connection: MoveDb = db): Promise<boolean> {
  if (card.boardId !== board.id || !Number.isSafeInteger(targetStatusId) || board.closedAt) return false;
  if (await canEditBoard(user, board, connection)) return true;
  if (card.archivedAt != null || !(await canAccessBoard(user, board, "read", connection))) return false;
  const rules = await getOfficeMoveRules(user, board, connection);
  if (!rules || card.statusId === targetStatusId || !rules.sourceStatusIds.includes(card.statusId) || !rules.targetStatusIds.includes(targetStatusId)) return false;
  const [target] = await connection.select({ id: boardStatuses.id }).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.boardId, board.id), eq(boardStatuses.id, targetStatusId)))).limit(1);
  return !!target;
}
