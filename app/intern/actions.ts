// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { userBoardOrder } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { getAccessibleBoards } from "@/lib/authz";
import { savePersonalOrder } from "@/lib/board-order";
import { accessibleAreas } from "@/lib/meetings/access";
import { accessibleRegisters } from "@/lib/resolutions/access";
import { accessibleCashbooks } from "@/lib/cashbook/access";
import { accessibleRoadmaps } from "@/lib/roadmaps/access";

/** Persönliche Board-Reihenfolge speichern (nur zugängliche Boards). */
export async function reorderBoardsAction(orderedIds: number[]): Promise<void> {
  const user = await requireUser();
  const accessible = new Set((await getAccessibleBoards(user)).map((b) => b.id));
  const valid = orderedIds.filter((id) => accessible.has(id));
  await db.transaction(async (tx) => {
    for (let i = 0; i < valid.length; i++) {
      await tx
        .insert(userBoardOrder)
        .values({ userId: user.id, boardId: valid[i], position: i })
        .onConflictDoUpdate({
          target: [userBoardOrder.userId, userBoardOrder.boardId],
          set: { position: i },
        });
    }
  });
  revalidatePath("/intern");
}

/** Persönliche Reihenfolge der Sitzungsbereiche speichern (nur aktuell sichtbare). */
export async function reorderMeetingAreasAction(orderedIds: number[]): Promise<void> {
  const user = await requireUser();
  const visible = (await accessibleAreas(user)).map((area) => area.id);
  await savePersonalOrder("meeting_area", user.id, orderedIds, visible);
  revalidatePath("/intern/sitzungen");
}

/** Persönliche Reihenfolge der Beschluss-Unterregister speichern (nur freigegebene). */
export async function reorderResolutionRegistersAction(orderedIds: number[]): Promise<void> {
  const user = await requireUser();
  const visible = (await accessibleRegisters(user)).map((register) => register.id);
  await savePersonalOrder("resolution_register", user.id, orderedIds, visible);
  revalidatePath("/intern/beschlussregister");
}

/** Persönliche Reihenfolge der Kassenbücher speichern (nur aktuell zugängliche). */
export async function reorderCashbooksAction(orderedIds: number[]): Promise<void> {
  const user = await requireUser();
  const visible = (await accessibleCashbooks(user)).map((book) => book.id);
  await savePersonalOrder("cashbook", user.id, orderedIds, visible);
  revalidatePath("/intern/kassenbuch");
}

/** Persönliche Reihenfolge der Vorhaben speichern (nur aktuell sichtbare). */
export async function reorderRoadmapsAction(orderedIds: number[]): Promise<void> {
  const user = await requireUser();
  const visible = (await accessibleRoadmaps(user)).map((roadmap) => roadmap.id);
  await savePersonalOrder("roadmap", user.id, orderedIds, visible);
  revalidatePath("/intern/vorhaben");
}
