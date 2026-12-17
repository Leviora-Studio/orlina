// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Archive visibility (Migration 0119). Kept free of authz imports so that the
// board, finance and cashbook access checks can use it without import cycles.
import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { archiveAccess, fiscalYearAccounts, fiscalYears, groups, userGroups, type User } from "@/lib/db/schema";

type Reader = Pick<typeof db, "select">;

/** Admins and holders of an archive grant (directly or via an active group). */
export async function isArchiveReader(user: User, reader: Reader = db): Promise<boolean> {
  if (!user.isActive) return false;
  if (user.role === "admin") return true;
  const groupIds = (await reader.select({ id: userGroups.groupId }).from(userGroups).where(eq(userGroups.userId, user.id))).map(row => row.id);
  const rows = await reader.select({ id: archiveAccess.id }).from(archiveAccess)
    .leftJoin(groups, eq(groups.id, archiveAccess.groupId))
    .where(or(eq(archiveAccess.userId, user.id), groupIds.length ? and(inArray(archiveAccess.groupId, groupIds), isNull(groups.deletedAt)) : undefined))
    .limit(1);
  return rows.length > 0;
}

export async function isFiscalYearArchived(fiscalYearId: number | null | undefined, reader: Reader = db): Promise<boolean> {
  if (fiscalYearId == null) return false;
  const [row] = await reader.select({ archivedAt: fiscalYears.archivedAt }).from(fiscalYears).where(eq(fiscalYears.id, fiscalYearId));
  return !!row?.archivedAt;
}

/** A cashbook or finance overview belongs to an archived year when its account is part of it. */
export async function isAccountYearArchived(accountId: number | null | undefined, year: number | null | undefined, reader: Reader = db): Promise<boolean> {
  if (accountId == null || year == null) return false;
  const rows = await reader.select({ id: fiscalYears.id }).from(fiscalYears)
    .innerJoin(fiscalYearAccounts, eq(fiscalYearAccounts.fiscalYearId, fiscalYears.id))
    .where(and(eq(fiscalYears.year, year), eq(fiscalYearAccounts.accountId, accountId), isNotNull(fiscalYears.archivedAt))).limit(1);
  return rows.length > 0;
}

/** Ids of all archived fiscal years. */
export async function archivedFiscalYearIds(reader: Reader = db): Promise<Set<number>> {
  return new Set((await reader.select({ id: fiscalYears.id }).from(fiscalYears).where(isNotNull(fiscalYears.archivedAt))).map(row => row.id));
}
