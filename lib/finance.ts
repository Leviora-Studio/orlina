// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { asResourceViewer } from "@/lib/system-user";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { isResourceOwner, additionalOwnedIds } from "@/lib/board-ownership";
import { and, eq, inArray, or } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import {
  boards,
  financeBoardAccess,
  financeBoards,
  financeBoardSources,
  users,
  type FinanceBoard,
  type User,
} from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { isAccountYearArchived, isArchiveReader, isFiscalYearArchived } from "@/lib/archive-access";
import { canAccessBoard, getUserGroupIds } from "@/lib/authz";
import { isDbId } from "@/lib/db-id";

/**
 * Quell-Boards eines Finanzboards, aufgeteilt danach, ob der **Eigentümer**
 * aktuell Zugriff darauf hat (Live-Prüfung). Die Finanzansicht zeigt nur die
 * Daten zugänglicher Quell-Boards; auf nicht-zugängliche wird hingewiesen.
 */
export async function resolveSourceBoards(fb: FinanceBoard): Promise<{
  accessible: { id: number; name: string; expiredStatusId: number | null }[];
  inaccessible: { id: number; name: string }[];
}> {
  const rows = await db
    .select({
      board: boards,
      expiredStatusId: financeBoardSources.expiredStatusId,
    })
    .from(financeBoardSources)
    .innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, financeBoardSources.boardId)))
    .where(eq(financeBoardSources.financeBoardId, fb.id))
    .orderBy(boards.name);

  const [ownerUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, fb.ownerId))
    .limit(1);

  const accessible: { id: number; name: string; expiredStatusId: number | null }[] = [];
  const inaccessible: { id: number; name: string }[] = [];
  // Archivierte Antragsboards fließen nur in ebenfalls archivierte Übersichten ein: Sonst sähen
  // Freigaben einer offenen Übersicht Archivinhalte ohne Archiv-Freigabe.
  const financeArchived = await isAccountYearArchived(fb.accountId, fb.year);
  for (const r of rows) {
    const archivedSource = !financeArchived && (await isFiscalYearArchived(r.board.fiscalYearId));
    if (ownerUser && !archivedSource && (await canAccessBoard(asResourceViewer(ownerUser), r.board))) {
      accessible.push({ id: r.board.id, name: r.board.name, expiredStatusId: r.expiredStatusId });
    } else {
      inaccessible.push({ id: r.board.id, name: r.board.name });
    }
  }
  return { accessible, inaccessible };
}

export async function getFinanceBoardById(
  id: number,
): Promise<FinanceBoard | undefined> {
  if (!isDbId(id)) return undefined; // NaN/ungültige oder außerhalb von int4 liegende ID → 404
  const [row] = await db
    .select()
    .from(financeBoards)
    .where(trashAnd(activeRows.financeBoards, eq(financeBoards.id, id)))
    .limit(1);
  return row;
}

type Reader = Pick<typeof db, "select">;

/** Sehen: admin ODER Eigentümer ODER Freigabe (Nutzer/Gruppe). */
export async function canAccessFinanceBoard(
  user: User,
  fb: FinanceBoard,
  access: "read" | "write" = "read",
  reader: Reader = db,
): Promise<boolean> {
  if (!user.isActive || fb.deletedAt) return false;
  // Archivierte Haushaltsjahre: nur lesend über die Archiv-Freigabe; gesperrt = nur lesend.
  if (await isAccountYearArchived(fb.accountId, fb.year, reader)) return access === "read" && await isArchiveReader(user, reader);
  if (access === "write" && fb.closedAt) return false;
  if (user.role === "admin") return true;
  if (await isResourceOwner("finance",fb,user.id,reader)) return true;
  const groupIds = await getUserGroupIds(user.id, reader);
  const rows = await reader
    .select({ id: financeBoardAccess.id })
    .from(financeBoardAccess)
    .where(
      trashAnd(activeRows.financeBoardAccess, and(
        eq(financeBoardAccess.financeBoardId, fb.id),
        access === "write" ? eq(financeBoardAccess.accessLevel, "write") : undefined,
        or(
          eq(financeBoardAccess.userId, user.id),
          groupIds.length
            ? inArray(financeBoardAccess.groupId, groupIds)
            : undefined,
        ),
      )),
    )
    .limit(1);
  return rows.length > 0;
}

/** Verwalten (Name, Konto, Quellen, Freigaben, Plan, löschen): admin ODER Eigentümer. */
export async function canManageFinanceBoard(user: User, fb: FinanceBoard, reader: Reader = db): Promise<boolean> {
  if (!user.isActive || fb.deletedAt || fb.closedAt) return false;
  return user.role === "admin" || await isResourceOwner("finance",fb,user.id,reader);
}

/** Zugängliche Finanzübersichten ohne archivierte Haushaltsjahre (diese stehen im Archiv). */
export async function getAccessibleFinanceBoards(
  user: User,
): Promise<FinanceBoard[]> {
  const result: FinanceBoard[] = [];
  for (const fb of await accessibleFinanceBoardsIncludingArchived(user)) if (!(await isAccountYearArchived(fb.accountId, fb.year))) result.push(fb);
  return result;
}

async function accessibleFinanceBoardsIncludingArchived(
  user: User,
): Promise<FinanceBoard[]> {
  if (!user.isActive) return [];
  if (user.role === "admin") {
    return db.select().from(financeBoards).where(activeRows.financeBoards).orderBy(financeBoards.name);
  }
  const groupIds = await getUserGroupIds(user.id);
  const ownerRows = await db
    .select({ id: financeBoards.id })
    .from(financeBoards)
    .where(trashAnd(activeRows.financeBoards, eq(financeBoards.ownerId, user.id)));
  const userRows = await db
    .select({ id: financeBoardAccess.financeBoardId })
    .from(financeBoardAccess)
    .where(trashAnd(activeRows.financeBoardAccess, eq(financeBoardAccess.userId, user.id)));
  const groupRows = groupIds.length
    ? await db
        .select({ id: financeBoardAccess.financeBoardId })
        .from(financeBoardAccess)
        .where(trashAnd(activeRows.financeBoardAccess, inArray(financeBoardAccess.groupId, groupIds)))
    : [];
  const ids = Array.from(
    new Set([...ownerRows, ...await additionalOwnedIds("finance",user.id), ...userRows, ...groupRows].map((r) => r.id)),
  );
  if (!ids.length) return [];
  return db
    .select()
    .from(financeBoards)
    .where(trashAnd(activeRows.financeBoards, inArray(financeBoards.id, ids)))
    .orderBy(financeBoards.name);
}

export async function requireFinanceAccess(
  id: number,
): Promise<{ user: User; fb: FinanceBoard }> {
  const user = await requireUser();
  const fb = await getFinanceBoardById(id);
  if (!fb || !(await canAccessFinanceBoard(user, fb))) notFound();
  return { user, fb };
}

export async function requireFinanceManage(
  id: number,
): Promise<{ user: User; fb: FinanceBoard }> {
  const user = await requireUser();
  const fb = await getFinanceBoardById(id);
  if (!fb || !(await canManageFinanceBoard(user, fb))) notFound();
  return { user, fb };
}

/** Effective write access: owner/admin or any matching write grant. */
export async function canEditFinanceBoard(user: User, fb: FinanceBoard, reader: Reader = db): Promise<boolean> {
  return canAccessFinanceBoard(user, fb, "write", reader);
}

export async function requireFinanceWrite(id: number): Promise<{ user: User; fb: FinanceBoard }> {
  const user = await requireUser();
  const fb = await getFinanceBoardById(id);
  if (!fb || !(await canEditFinanceBoard(user, fb))) notFound();
  return { user, fb };
}

type FinanceTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Re-reads person (FOR SHARE) and finance board (FOR UPDATE on manage, FOR SHARE on write)
 * inside a writing transaction, verifying isActive, sessionVersion and live permissions.
 */
export async function lockLiveFinanceActor(
  tx: FinanceTx,
  user: User,
  fbId: number,
  mode: "write" | "manage",
): Promise<{ user: User; fb: FinanceBoard } | null> {
  if (!isDbId(fbId)) return null;
  const [liveUser] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
  const [fb] = await tx
    .select()
    .from(financeBoards)
    .where(trashAnd(activeRows.financeBoards, eq(financeBoards.id, fbId)))
    .for(mode === "manage" ? "update" : "share");
  if (!liveUser?.isActive || liveUser.isSystem || liveUser.sessionVersion !== user.sessionVersion || !fb) return null;
  const allowed = mode === "manage"
    ? await canManageFinanceBoard(liveUser, fb, tx)
    : await canEditFinanceBoard(liveUser, fb, tx);
  return allowed ? { user: liveUser, fb } : null;
}
