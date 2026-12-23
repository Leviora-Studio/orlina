// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  userBoardOrder,
  userFinanceBoardOrder,
  userInventoryBoardOrder,
  userMeetingAreaOrder,
  userResolutionRegisterOrder,
  userCashbookOrder,
  userRoadmapOrder,
} from "@/lib/db/schema";

function applyOrder<T extends { id: number; name: string }>(
  boards: T[],
  pos: Map<number, number>,
): T[] {
  return [...boards].sort((a, b) => {
    const pa = pos.get(a.id);
    const pb = pos.get(b.id);
    // Gespeicherte Reihenfolge zuerst; neue (ungeordnete) Boards alphabetisch ans Ende.
    if (pa != null && pb != null) return pa - pb;
    if (pa != null) return -1;
    if (pb != null) return 1;
    return a.name.localeCompare(b.name, "de");
  });
}

/** Sortiert Boards nach der persönlichen Reihenfolge des Nutzers. */
export async function sortByUserBoardOrder<T extends { id: number; name: string }>(
  userId: number,
  boards: T[],
): Promise<T[]> {
  const rows = await db
    .select()
    .from(userBoardOrder)
    .where(eq(userBoardOrder.userId, userId));
  return applyOrder(boards, new Map(rows.map((r) => [r.boardId, r.position])));
}

/** Sortiert Finanzübersichten nach der persönlichen Reihenfolge des Nutzers. */
export async function sortByUserFinanceBoardOrder<
  T extends { id: number; name: string },
>(userId: number, boards: T[]): Promise<T[]> {
  const rows = await db
    .select()
    .from(userFinanceBoardOrder)
    .where(eq(userFinanceBoardOrder.userId, userId));
  return applyOrder(
    boards,
    new Map(rows.map((r) => [r.financeBoardId, r.position])),
  );
}

/** Sortiert Inventar-Boards nach der persönlichen Reihenfolge des Nutzers. */
export async function sortByUserInventoryBoardOrder<
  T extends { id: number; name: string },
>(userId: number, boards: T[]): Promise<T[]> {
  const rows = await db
    .select()
    .from(userInventoryBoardOrder)
    .where(eq(userInventoryBoardOrder.userId, userId));
  return applyOrder(boards, new Map(rows.map((r) => [r.boardId, r.position])));
}

// ---------------------------------------------------------------------------
// Persönliche Reihenfolge für Sitzungsbereiche, Beschluss-Unterregister,
// Kassenbücher (Migration 0132) und Vorhaben (Migration 0140). Anders als bei Boards bleibt für noch nicht
// einsortierte Einträge die fachliche Standardreihenfolge erhalten (z. B. die
// vom Admin festgelegte Unterregister-Reihenfolge), nicht die alphabetische.
// ---------------------------------------------------------------------------

export type PersonalOrderKind = "meeting_area" | "resolution_register" | "cashbook" | "roadmap";

const personalOrderTables = {
  meeting_area: { table: userMeetingAreaOrder, column: userMeetingAreaOrder.areaId, user: userMeetingAreaOrder.userId },
  resolution_register: { table: userResolutionRegisterOrder, column: userResolutionRegisterOrder.registerId, user: userResolutionRegisterOrder.userId },
  cashbook: { table: userCashbookOrder, column: userCashbookOrder.cashbookId, user: userCashbookOrder.userId },
  roadmap: { table: userRoadmapOrder, column: userRoadmapOrder.roadmapId, user: userRoadmapOrder.userId },
} as const;

/** Advisory-Lock-Namensraum je Art (serialisiert parallele Speichervorgänge einer Person). */
const PERSONAL_ORDER_LOCK = { meeting_area: 813201, resolution_register: 813202, cashbook: 813203, roadmap: 813204 } as const;

/** Höchstzahl übernommener IDs je Speichervorgang (Schutz vor übergroßen Requests). */
export const MAX_PERSONAL_ORDER_IDS = 1000;

/** Gespeicherte Positionen zuerst; übrige behalten stabil ihre Standardreihenfolge. */
export function applyPersonalOrder<T extends { id: number }>(items: T[], pos: Map<number, number>): T[] {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const pa = pos.get(a.item.id);
      const pb = pos.get(b.item.id);
      if (pa != null && pb != null) return pa - pb || a.index - b.index;
      if (pa != null) return -1;
      if (pb != null) return 1;
      return a.index - b.index;
    })
    .map(({ item }) => item);
}

/** Sortiert bereits berechtigungsgefilterte Einträge nach der persönlichen Reihenfolge. */
export async function sortByPersonalOrder<T extends { id: number }>(
  kind: PersonalOrderKind,
  userId: number,
  items: T[],
): Promise<T[]> {
  if (items.length < 2) return items;
  const spec = personalOrderTables[kind];
  const rows = await db
    .select({ id: spec.column, position: spec.table.position })
    .from(spec.table)
    .where(eq(spec.user, userId));
  return applyPersonalOrder(items, new Map(rows.map((r) => [r.id, r.position])));
}

/** Bereinigt eine Client-Liste: nur sichere, positive, eindeutige IDs in Eingabereihenfolge. */
export function normalizeOrderIds(orderedIds: unknown): number[] {
  if (!Array.isArray(orderedIds)) return [];
  const seen = new Set<number>();
  for (const value of orderedIds.slice(0, MAX_PERSONAL_ORDER_IDS)) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= 2147483647) seen.add(value);
  }
  return [...seen];
}

/**
 * Speichert die persönliche Reihenfolge. `visibleIds` muss die live geprüfte
 * Menge der aktuell sichtbaren Einträge sein; unbekannte/fremde IDs werden
 * ignoriert. Parallele Aufrufe derselben Person werden per Advisory-Lock
 * serialisiert, Wiederholungen sind idempotent (Upsert).
 */
export async function savePersonalOrder(
  kind: PersonalOrderKind,
  userId: number,
  orderedIds: unknown,
  visibleIds: Iterable<number>,
): Promise<number[]> {
  const visible = new Set(visibleIds);
  const valid = normalizeOrderIds(orderedIds).filter((id) => visible.has(id));
  if (!valid.length) return valid;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${PERSONAL_ORDER_LOCK[kind]}, ${userId})`);
    for (let i = 0; i < valid.length; i++) {
      const id = valid[i];
      if (kind === "meeting_area") {
        await tx.insert(userMeetingAreaOrder).values({ userId, areaId: id, position: i })
          .onConflictDoUpdate({ target: [userMeetingAreaOrder.userId, userMeetingAreaOrder.areaId], set: { position: i } });
      } else if (kind === "resolution_register") {
        await tx.insert(userResolutionRegisterOrder).values({ userId, registerId: id, position: i })
          .onConflictDoUpdate({ target: [userResolutionRegisterOrder.userId, userResolutionRegisterOrder.registerId], set: { position: i } });
      } else if (kind === "roadmap") {
        await tx.insert(userRoadmapOrder).values({ userId, roadmapId: id, position: i })
          .onConflictDoUpdate({ target: [userRoadmapOrder.userId, userRoadmapOrder.roadmapId], set: { position: i } });
      } else {
        await tx.insert(userCashbookOrder).values({ userId, cashbookId: id, position: i })
          .onConflictDoUpdate({ target: [userCashbookOrder.userId, userCashbookOrder.cashbookId], set: { position: i } });
      }
    }
  });
  return valid;
}
