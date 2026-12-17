// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Zugriff auf Unterregister des Beschlussregisters: Admins dürfen alles; sonst gelten
// direkte und Gruppenfreigaben (lesend/schreibend), die höchste gewinnt. Unterregister
// anlegen, Nummernformat, Freigaben und Löschen bleiben ausschließlich Admins vorbehalten.
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { resolutionRegisterAccess, resolutionRegisters, resolutionSettings, type ResolutionRegister, type User } from "@/lib/db/schema";
import { getUserGroupIds } from "@/lib/authz";

export class ResolutionError extends Error {}

export type RegisterLevel = "read" | "write";

type Reader = Pick<typeof db, "select">;

async function grantLevels(user: User, registerIds?: number[], reader: Reader = db): Promise<Map<number, RegisterLevel>> {
  const groupIds = await getUserGroupIds(user.id, reader);
  const rows = await reader
    .select({ registerId: resolutionRegisterAccess.registerId, level: resolutionRegisterAccess.accessLevel })
    .from(resolutionRegisterAccess)
    .where(and(
      registerIds ? inArray(resolutionRegisterAccess.registerId, registerIds.length ? registerIds : [-1]) : undefined,
      or(eq(resolutionRegisterAccess.userId, user.id), groupIds.length ? inArray(resolutionRegisterAccess.groupId, groupIds) : undefined),
    ));
  const levels = new Map<number, RegisterLevel>();
  for (const row of rows) if (levels.get(row.registerId) !== "write") levels.set(row.registerId, row.level);
  return levels;
}

/** Unterregister, die die Person sehen darf, mit ihrer Zugriffsstufe (Admin: alle, schreibend). */
export async function accessibleRegisters(user: User): Promise<(ResolutionRegister & { level: RegisterLevel })[]> {
  if (!user.isActive) return [];
  const registers = await db.select().from(resolutionRegisters).where(isNull(resolutionRegisters.deletedAt)).orderBy(asc(resolutionRegisters.position), asc(resolutionRegisters.name));
  if (user.role === "admin") return registers.map((register) => ({ ...register, level: "write" as const }));
  const levels = await grantLevels(user);
  return registers.flatMap((register) => {
    const level = levels.get(register.id);
    return level ? [{ ...register, level }] : [];
  });
}

export async function registerLevel(user: User, register: ResolutionRegister, reader: Reader = db): Promise<RegisterLevel | null> {
  if (!user.isActive || register.deletedAt) return null;
  if (user.role === "admin") return "write";
  return (await grantLevels(user, [register.id], reader)).get(register.id) ?? null;
}

export async function getRegister(id: number, reader: Reader = db): Promise<ResolutionRegister | null> {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return null;
  const [row] = await reader.select().from(resolutionRegisters).where(and(eq(resolutionRegisters.id, id), isNull(resolutionRegisters.deletedAt)));
  return row ?? null;
}

/** Wirft, wenn die Person das Unterregister nicht im verlangten Umfang nutzen darf. */
export async function requireRegister(user: User, id: number, mode: RegisterLevel = "read", reader: Reader = db): Promise<{ register: ResolutionRegister; level: RegisterLevel }> {
  const register = await getRegister(id, reader);
  const level = register ? await registerLevel(user, register, reader) : null;
  if (!register || !level || (mode === "write" && level !== "write")) throw new ResolutionError("Kein Zugriff auf dieses Beschlussregister.");
  return { register, level };
}

/** Ob das Gesamtregister öffentlich unter /beschlussregister erscheint (Admin-Schalter). */
export async function resolutionsPublic(): Promise<boolean> {
  const [row] = await db.select({ publicEnabled: resolutionSettings.publicEnabled }).from(resolutionSettings).where(eq(resolutionSettings.id, 1));
  return !!row?.publicEnabled;
}
