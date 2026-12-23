// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Zugriff auf Vorhaben, wie bei normalen Boards: Admins sehen und verwalten alles, Eigentümer
// verwalten, direkte und Gruppenfreigaben erlauben Lesen oder Lesen und Schreiben (die höchste
// gewinnt). Gelöschte Gruppen und deaktivierte Konten vermitteln keine Rechte.
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { groups, roadmapAccess, roadmapOwners, roadmaps, userGroups, users, type Roadmap, type User } from "@/lib/db/schema";
import type { RoadmapPerson } from "./model";

export class RoadmapError extends Error {}

export type RoadmapLevel = "read" | "write" | "manage";
/** Datenbankverbindung oder laufende Transaktion. */
export type Executor = Pick<typeof db, "select">;

const RANK: Record<RoadmapLevel, number> = { read: 1, write: 2, manage: 3 };
export const allows = (level: RoadmapLevel | null, required: RoadmapLevel) => level != null && RANK[level] >= RANK[required];

async function levels(user: User, plans: Roadmap[], executor: Executor): Promise<Map<number, RoadmapLevel>> {
  const result = new Map<number, RoadmapLevel>();
  if (!user.isActive || !plans.length) return result;
  if (user.role === "admin") return new Map(plans.map((plan) => [plan.id, "manage"]));
  const ids = plans.map((plan) => plan.id);
  const grants = await executor
    .select({ roadmapId: roadmapAccess.roadmapId, level: roadmapAccess.accessLevel })
    .from(roadmapAccess)
    .where(and(
      inArray(roadmapAccess.roadmapId, ids),
      or(
        eq(roadmapAccess.userId, user.id),
        inArray(roadmapAccess.groupId, db.select({ id: userGroups.groupId }).from(userGroups).innerJoin(groups, and(eq(groups.id, userGroups.groupId), isNull(groups.deletedAt))).where(eq(userGroups.userId, user.id))),
      ),
    ));
  for (const grant of grants) if (result.get(grant.roadmapId) !== "write") result.set(grant.roadmapId, grant.level);
  const owned = await executor.select({ id: roadmapOwners.boardId }).from(roadmapOwners).where(and(eq(roadmapOwners.userId, user.id), inArray(roadmapOwners.boardId, ids)));
  for (const row of owned) result.set(row.id, "manage");
  for (const plan of plans) if (plan.ownerId === user.id) result.set(plan.id, "manage");
  return result;
}

/** Alle sichtbaren Vorhaben mit der eigenen Zugriffsstufe (alphabetisch). */
export async function accessibleRoadmaps(user: User): Promise<(Roadmap & { level: RoadmapLevel })[]> {
  if (!user.isActive) return [];
  const rows = await db.select().from(roadmaps).where(isNull(roadmaps.deletedAt)).orderBy(asc(roadmaps.name), asc(roadmaps.id));
  const map = await levels(user, rows, db);
  return rows.flatMap((row) => {
    const level = map.get(row.id);
    return level ? [{ ...row, level }] : [];
  });
}

/** Wirft, wenn die Person das Vorhaben nicht im verlangten Umfang nutzen darf. */
export async function requireRoadmap(user: User, id: number, required: RoadmapLevel = "read", executor: Executor = db): Promise<{ roadmap: Roadmap; level: RoadmapLevel }> {
  const valid = Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
  const [roadmap] = valid ? await executor.select().from(roadmaps).where(and(eq(roadmaps.id, id), isNull(roadmaps.deletedAt))) : [];
  const level = roadmap ? (await levels(user, [roadmap], executor)).get(roadmap.id) ?? null : null;
  if (!roadmap || !level || !allows(level, required)) throw new RoadmapError("Kein Zugriff auf dieses Vorhaben.");
  return { roadmap, level };
}

/** Aktive Personen mit Zugriff (Eigentümer, Freigaben, Gruppen, Admins); auswählbar als verantwortlich. */
export async function roadmapMembers(roadmap: Pick<Roadmap, "id" | "ownerId">, executor: Executor = db): Promise<RoadmapPerson[]> {
  const rows = await executor
    .select({ id: users.id, username: users.username, name: users.name, avatarPath: users.avatarPath })
    .from(users)
    .where(and(
      eq(users.isActive, true),
      eq(users.isSystem, false),
      or(
        eq(users.role, "admin"),
        eq(users.id, roadmap.ownerId),
        sql`exists(select 1 from ${roadmapOwners} where ${roadmapOwners.boardId} = ${roadmap.id} and ${roadmapOwners.userId} = ${users.id})`,
        sql`exists(select 1 from ${roadmapAccess} where ${roadmapAccess.roadmapId} = ${roadmap.id} and ${roadmapAccess.userId} = ${users.id})`,
        sql`exists(select 1 from ${roadmapAccess} join ${userGroups} on ${userGroups.groupId} = ${roadmapAccess.groupId} join ${groups} on ${groups.id} = ${userGroups.groupId} and ${groups.deletedAt} is null where ${roadmapAccess.roadmapId} = ${roadmap.id} and ${userGroups.userId} = ${users.id})`,
      ),
    ))
    .orderBy(asc(users.username));
  return rows.map(({ avatarPath, ...person }) => ({ ...person, avatarUrl: avatarPath ? `/api/avatar/${person.id}` : null }));
}
