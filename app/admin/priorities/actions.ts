// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { priorities } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";
import { isDbId } from "@/lib/db-id";
import { PRIORITY_COLOR_OPTIONS } from "@/lib/constants";

export type State = { error?: string; success?: string };

const colorValues = PRIORITY_COLOR_OPTIONS.map((o) => o.value) as [
  string,
  ...string[],
];

const schema = z.object({
  label: z.string().min(1, "Bezeichnung erforderlich.").max(40),
  color: z.enum(colorValues),
});

export async function createPriorityAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  const parsed = schema.safeParse({
    label: formData.get("label"),
    color: formData.get("color"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const [row] = await tx.select({ m: max(priorities.position) }).from(priorities).where(activeRows.priorities);
    await tx.insert(priorities).values({
      label: parsed.data.label,
      color: parsed.data.color,
      position: (row?.m ?? -1) + 1,
    });
    return { success: `Priorität „${parsed.data.label}" angelegt.` };
  });
  if (res.error) return res;
  revalidatePath("/admin/priorities");
  return res;
}

export async function updatePriorityAction(
  id: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isDbId(id)) return { error: "Ungültige Priorität." };
  const parsed = schema.safeParse({
    label: formData.get("label"),
    color: formData.get("color"),
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const updated = await tx
      .update(priorities)
      .set({ label: parsed.data.label, color: parsed.data.color })
      .where(and(activeRows.priorities, eq(priorities.id, id)))
      .returning({ id: priorities.id });
    if (!updated.length) return { error: "Priorität nicht gefunden." };
    return { success: "Gespeichert." };
  });
  if (res.error) return res;
  revalidatePath("/admin/priorities");
  return res;
}

export async function deletePriorityAction(id: number, confirmation?: unknown): Promise<{ error?: string } | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "priority", id, confirmation); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/priorities"); revalidatePath("/intern", "layout"); revalidatePath("/");
}
