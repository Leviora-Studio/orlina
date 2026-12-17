// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { ResolutionError } from "@/lib/resolutions/access";
import { createResolution, reinstateResolution, repealResolution, updateResolution, type ResolutionInput } from "@/lib/resolutions/service";
import { moveToTrash, TrashError } from "@/lib/trash";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { resolutions } from "@/lib/db/schema";
import { isDbId } from "@/lib/db-id";

export type ResolutionState = { error?: string; success?: string };

const input = (formData: FormData): ResolutionInput => ({
  title: formData.get("title"), body: formData.get("body"), decidedOn: formData.get("decidedOn"), meeting: formData.get("meeting"),
  meetingLabel: formData.get("meetingLabel"), votesYes: formData.get("votesYes"), votesNo: formData.get("votesNo"),
  votesAbstain: formData.get("votesAbstain"), effectiveFrom: formData.get("effectiveFrom"), isPublic: formData.get("isPublic"),
  internalNote: formData.get("internalNote"),
});

function refresh(resolutionId?: number) {
  revalidatePath("/intern/beschlussregister", "layout");
  revalidatePath("/beschlussregister", "layout");
  if (resolutionId) revalidatePath(`/intern/beschlussregister/beschluss/${resolutionId}`);
}

async function run(fn: () => Promise<unknown>, success?: string, resolutionId?: number): Promise<ResolutionState> {
  try {
    await fn();
  } catch (error) {
    if (error instanceof ResolutionError || error instanceof TrashError) return { error: error.message };
    throw error;
  }
  refresh(resolutionId);
  return success ? { success } : {};
}

export async function createResolutionAction(registerId: number, _: ResolutionState, formData: FormData): Promise<ResolutionState> {
  const user = await requireUser();
  let id = 0;
  const result = await run(async () => { id = (await createResolution(user, registerId, input(formData))).id; });
  if (result.error) return result;
  redirect(`/intern/beschlussregister/beschluss/${id}?neu=1`);
}

export async function updateResolutionAction(id: number, revision: number, _: ResolutionState, formData: FormData): Promise<ResolutionState> {
  const user = await requireUser();
  const result = await run(() => updateResolution(user, id, input(formData), revision), undefined, id);
  if (result.error) return result;
  redirect(`/intern/beschlussregister/beschluss/${id}`);
}

export async function repealResolutionAction(id: number, revision: number, _: ResolutionState, formData: FormData): Promise<ResolutionState> {
  const user = await requireUser();
  return run(() => repealResolution(user, id, { repealedOn: formData.get("repealedOn"), note: formData.get("repealNote") }, revision), "Gespeichert.", id);
}

export async function reinstateResolutionAction(id: number, revision: number): Promise<ResolutionState> {
  const user = await requireUser();
  return run(() => reinstateResolution(user, id, revision), undefined, id);
}

/** Beschluss in den 30-Tage-Papierkorb (Wiederherstellung durch Admins). */
export async function deleteResolutionAction(id: number, _registerId: unknown, revision: number, confirmation?: string): Promise<ResolutionState> {
  const user = await requireUser();
  if (!isDbId(id)) return { error: "Der Beschluss ist nicht verfügbar." };
  // Weiterleitung auf das tatsächliche Unterregister des Beschlusses (serverseitig ermittelt),
  // nie auf einen vom Client gebundenen Wert.
  const [row] = await db.select({ registerId: resolutions.registerId }).from(resolutions).where(eq(resolutions.id, id));
  const result = await run(() => moveToTrash(user, "resolution", id, confirmation, { revision }));
  if (result.error) return result;
  redirect(row ? `/intern/beschlussregister/${row.registerId}` : "/intern/beschlussregister");
}
