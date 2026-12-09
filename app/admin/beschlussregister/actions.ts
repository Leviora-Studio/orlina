// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { ResolutionError } from "@/lib/resolutions/access";
import { addRegisterAccess, createRegister, moveRegister, removeRegisterAccess, setResolutionsPublic, updateRegister, updateRegisterAccess, updateRegisterNumbering } from "@/lib/resolutions/service";
import { moveToTrash, TrashError } from "@/lib/trash";

export type State = { error?: string; success?: string };

function refresh(id?: number) {
  revalidatePath("/admin/beschlussregister");
  if (id) revalidatePath(`/admin/beschlussregister/${id}`);
  revalidatePath("/intern/beschlussregister", "layout");
  revalidatePath("/beschlussregister", "layout");
}

async function run(fn: () => Promise<unknown>, success?: string, id?: number): Promise<State> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof ResolutionError || error instanceof TrashError) return { error: error.message };
    throw error;
  }
  refresh(id);
  return success ? { success } : {};
}

const numbering = (formData: FormData) => ({
  prefix: formData.get("prefix"), separator: formData.get("separator"), padding: formData.get("padding"),
  code: formData.get("code"), next: formData.get("next"),
});

export async function setResolutionsPublicAction(enabled: boolean, confirmation?: string): Promise<State> {
  const user = await requireAdmin();
  return run(() => setResolutionsPublic(user, enabled, confirmation));
}

export async function createRegisterAction(_: State, formData: FormData): Promise<State> {
  const user = await requireAdmin();
  let id = 0;
  const result = await run(async () => { id = await createRegister(user, { name: formData.get("name"), description: formData.get("description"), numbering: numbering(formData) }); });
  if (result.error) return result;
  redirect(`/admin/beschlussregister/${id}`);
}

export async function updateRegisterAction(id: number, revision: number, _: State, formData: FormData): Promise<State> {
  const user = await requireAdmin();
  return run(() => updateRegister(user, id, { name: formData.get("name"), description: formData.get("description") }, revision), "Gespeichert.", id);
}

export async function updateNumberingAction(id: number, revision: number, _: State, formData: FormData): Promise<State> {
  const user = await requireAdmin();
  return run(() => updateRegisterNumbering(user, id, numbering(formData), revision), "Nummernformat gespeichert. Es gilt ab dem nächsten Beschluss.", id);
}

export async function moveRegisterAction(id: number, direction: "up" | "down"): Promise<void> {
  const user = await requireAdmin();
  await run(() => moveRegister(user, id, direction));
}

export async function addUserAccessAction(registerId: number, _: State, formData: FormData): Promise<State> {
  const user = await requireAdmin();
  return run(() => addRegisterAccess(user, registerId, { userId: formData.get("userId") }, formData.get("accessLevel")), "Freigabe gespeichert.", registerId);
}

export async function addGroupAccessAction(registerId: number, _: State, formData: FormData): Promise<State> {
  const user = await requireAdmin();
  return run(() => addRegisterAccess(user, registerId, { groupId: formData.get("groupId") }, formData.get("accessLevel")), "Freigabe gespeichert.", registerId);
}

export async function updateAccessAction(registerId: number, accessId: number, formData: FormData): Promise<void> {
  const user = await requireAdmin();
  await run(() => updateRegisterAccess(user, registerId, accessId, formData.get("accessLevel")), undefined, registerId);
}

export async function removeAccessAction(registerId: number, accessId: number): Promise<void> {
  const user = await requireAdmin();
  await run(() => removeRegisterAccess(user, registerId, accessId), undefined, registerId);
}

/** Unterregister samt Beschlüssen in den 30-Tage-Papierkorb (LÖSCHEN und exakter Name). */
export async function deleteRegisterAction(id: number, confirmation?: string, name?: string): Promise<State> {
  const user = await requireAdmin();
  const result = await run(() => moveToTrash(user, "resolution_register", id, confirmation, { entityName: name }));
  if (result.error) return result;
  redirect("/admin/beschlussregister");
}
