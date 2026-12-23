// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import type { User } from "@/lib/db/schema";
import { RoadmapError } from "@/lib/roadmaps/access";
import * as service from "@/lib/roadmaps/service";
import { moveToTrash, TrashError } from "@/lib/trash";

export type RoadmapState = { error?: string };

async function run(work: (user: User) => Promise<unknown>): Promise<RoadmapState> {
  const user = await requireUser();
  try {
    await work(user);
  } catch (error) {
    if (error instanceof RoadmapError || error instanceof TrashError) return { error: error.message };
    throw error;
  }
  revalidatePath("/intern/vorhaben", "layout");
  return {};
}

export async function createRoadmapAction(input: service.RoadmapInput & { preset: string }): Promise<RoadmapState> {
  let id = 0;
  const state = await run(async (user) => { id = await service.createRoadmap(user, input); });
  if (state.error) return state;
  redirect(`/intern/vorhaben/${id}`);
}
export async function duplicateRoadmapAction(roadmapId: number, input: service.DuplicateInput): Promise<RoadmapState> {
  let id = 0;
  const state = await run(async (user) => { id = await service.duplicateRoadmap(user, roadmapId, input); });
  if (state.error) return state;
  redirect(`/intern/vorhaben/${id}`);
}
export async function updateRoadmapAction(id: number, input: service.RoadmapInput) { return run((user) => service.updateRoadmap(user, id, input)); }

export async function grantAccessAction(id: number, subject: { userId?: string; groupId?: string }, level: string) { return run((user) => service.grantRoadmapAccess(user, id, subject, level)); }
export async function changeAccessAction(id: number, accessId: number, level: string) { return run((user) => service.changeRoadmapAccess(user, id, accessId, level)); }

export async function createSectionAction(id: number, input: service.SectionInput) { return run((user) => service.createSection(user, id, input)); }
export async function updateSectionAction(id: number, sectionId: number, input: service.SectionInput) { return run((user) => service.updateSection(user, id, sectionId, input)); }
export async function moveSectionAction(id: number, sectionId: number, direction: "up" | "down") { return run((user) => service.moveSection(user, id, sectionId, direction)); }
export async function deleteSectionAction(id: number, sectionId: number) { return run((user) => service.deleteSection(user, id, sectionId)); }

export async function createGoalAction(id: number, input: service.GoalInput) { return run((user) => service.createGoal(user, id, input)); }
export async function updateGoalTextAction(goalId: number, input: { title: string; description: string; result: string }, revision: number) { return run((user) => service.updateGoalText(user, goalId, input, revision)); }
export async function setGoalStatusAction(goalId: number, status: string) { return run((user) => service.setGoalStatus(user, goalId, status)); }
export async function setGoalProgressAction(goalId: number, value: number) { return run((user) => service.setGoalProgress(user, goalId, value)); }
export async function setGoalDateAction(goalId: number, date: string) { return run((user) => service.setGoalDate(user, goalId, date)); }
export async function setGoalAssigneesAction(goalId: number, ids: number[]) { return run((user) => service.setGoalAssignees(user, goalId, ids)); }
export async function moveGoalAction(goalId: number, sectionId: number | null, orderedIds?: number[]) { return run((user) => service.moveGoal(user, goalId, sectionId, orderedIds)); }

export async function addStepAction(goalId: number, title: string) { return run((user) => service.addStep(user, goalId, title)); }
export async function updateStepAction(goalId: number, stepId: number, input: { done?: boolean; title?: string }) { return run((user) => service.updateStep(user, goalId, stepId, input)); }
export async function removeStepAction(goalId: number, stepId: number) { return run((user) => service.removeStep(user, goalId, stepId)); }
export async function reorderStepsAction(goalId: number, ids: number[]) { return run((user) => service.reorderSteps(user, goalId, ids)); }

export async function addCommentAction(goalId: number, body: string) { return run((user) => service.addComment(user, goalId, body)); }
export async function deleteCommentAction(goalId: number, commentId: number) { return run((user) => service.deleteComment(user, goalId, commentId)); }

/** 30 Tage Papierkorb; Bestätigungswort und Name werden dort serverseitig geprüft. */
export async function deleteRoadmapAction(id: number, confirmation?: string, name?: string): Promise<RoadmapState> {
  const state = await run((user) => moveToTrash(user, "roadmap", id, confirmation, { entityName: name }));
  if (state.error) return state;
  redirect("/intern/vorhaben");
}
export async function deleteGoalAction(roadmapId: number, goalId: number, confirmation?: string): Promise<RoadmapState> {
  const state = await run((user) => moveToTrash(user, "roadmap_goal", goalId, confirmation));
  if (state.error) return state;
  redirect(`/intern/vorhaben/${roadmapId}`);
}
