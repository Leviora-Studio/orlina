// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { activeRows } from "@/lib/trash-visibility";
import { isDbId } from "@/lib/db-id";
import { z } from "zod";
import { db } from "@/lib/db";
import { groups, userGroups, users } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";

export type State = { error?: string; success?: string };

const groupSchema = z.object({
  name: z.string().min(1, "Name erforderlich.").max(60),
  description: z.string().max(300).optional(),
});

export async function createGroupAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  const parsed = groupSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const exists = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.name, parsed.data.name))
      .limit(1);
    if (exists.length) return { error: "Gruppenname bereits vergeben." };

    await tx
      .insert(groups)
      .values({ name: parsed.data.name, description: parsed.data.description ?? null });
    return { success: `Gruppe „${parsed.data.name}" angelegt.` };
  });
  if (res.error) return res;
  revalidatePath("/admin/groups");
  return res;
}

export async function renameGroupAction(
  groupId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isDbId(groupId)) return { error: "Ungültige Gruppe." };
  const parsed = groupSchema.safeParse({
    name: formData.get("name"),
    description: formData.get("description") || undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const [group] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(activeRows.groups, eq(groups.id, groupId)))
      .for("update");
    if (!group) return { error: "Gruppe nicht gefunden." };
    const [clash] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(eq(groups.name, parsed.data.name))
      .limit(1);
    if (clash && clash.id !== groupId) {
      return { error: "Gruppenname bereits vergeben." };
    }
    await tx
      .update(groups)
      .set({ name: parsed.data.name, description: parsed.data.description ?? null })
      .where(eq(groups.id, groupId));
    return { success: "Gespeichert." };
  });
  if (res.error) return res;
  revalidatePath("/admin/groups");
  revalidatePath(`/admin/groups/${groupId}`);
  return res;
}

export async function deleteGroupAction(groupId: number, confirmation?: unknown,entityName?:unknown): Promise<{ error?: string } | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "group", groupId, confirmation,{entityName}); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/groups"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

export async function addMemberAction(
  groupId: number,
  formData: FormData,
): Promise<void> {
  const user = await requireAdmin();
  const userId = Number(formData.get("userId"));
  if (!isDbId(groupId) || !isDbId(userId)) return;
  const added = await db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return false;
    const [group] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(activeRows.groups, eq(groups.id, groupId)))
      .for("share");
    if (!group) return false;
    // Nur aktive, reguläre Konten aufnehmen (nie deaktivierte oder Systemkonten).
    const [u] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.isSystem, false)))
      .for("share");
    if (!u) return false;
    await tx
      .insert(userGroups)
      .values({ groupId, userId })
      .onConflictDoNothing();
    return true;
  });
  if (added) revalidatePath(`/admin/groups/${groupId}`);
}

export async function removeMemberAction(
  groupId: number,
  userId: number,
): Promise<void> {
  const user = await requireAdmin();
  if (!isDbId(groupId) || !isDbId(userId)) return;
  const removed = await db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return false;
    const [group] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(and(activeRows.groups, eq(groups.id, groupId)))
      .for("share");
    if (!group) return false;
    await tx
      .delete(userGroups)
      .where(and(eq(userGroups.groupId, groupId), eq(userGroups.userId, userId)));
    return true;
  });
  if (removed) revalidatePath(`/admin/groups/${groupId}`);
}
