// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { roadmapAccess, roadmapActivity, roadmapGoalAssignees, roadmapGoalComments, roadmapGoals, roadmapGoalSteps, roadmapSections, users, type Roadmap, type User } from "@/lib/db/schema";
import { sortByPersonalOrder } from "@/lib/board-order";
import { formatDateTime, todayInBerlin } from "@/lib/dates";
import { accessibleRoadmaps, requireRoadmap, roadmapMembers, RoadmapError, type RoadmapLevel } from "./access";
import { dueDate, isOverdue, progressOf, type ActivityView, type GoalStatus, type GoalView, type RoadmapPerson, type RoadmapProgress, type SectionView } from "./model";

const sectionsOf = (roadmapId: number) => db.select({ id: roadmapSections.id, name: roadmapSections.name, startsOn: roadmapSections.startsOn, endsOn: roadmapSections.endsOn })
  .from(roadmapSections).where(eq(roadmapSections.roadmapId, roadmapId)).orderBy(asc(roadmapSections.position), asc(roadmapSections.id));

/** Ziele mit Zählern und den Verantwortlichen, die aktuell noch Zugriff haben. */
async function goalViews(roadmapId: number, members: RoadmapPerson[]): Promise<GoalView[]> {
  const goals = await db.select().from(roadmapGoals).where(and(eq(roadmapGoals.roadmapId, roadmapId), isNull(roadmapGoals.deletedAt))).orderBy(asc(roadmapGoals.position), asc(roadmapGoals.id));
  if (!goals.length) return [];
  const ids = goals.map((goal) => goal.id);
  const [steps, comments, assignments] = await Promise.all([
    db.select({ goalId: roadmapGoalSteps.goalId, total: sql<number>`count(*)::int`, done: sql<number>`(count(*) filter (where ${roadmapGoalSteps.done}))::int` }).from(roadmapGoalSteps).where(inArray(roadmapGoalSteps.goalId, ids)).groupBy(roadmapGoalSteps.goalId),
    db.select({ goalId: roadmapGoalComments.goalId, total: sql<number>`count(*)::int` }).from(roadmapGoalComments).where(inArray(roadmapGoalComments.goalId, ids)).groupBy(roadmapGoalComments.goalId),
    db.select().from(roadmapGoalAssignees).where(inArray(roadmapGoalAssignees.goalId, ids)),
  ]);
  const stepMap = new Map(steps.map((row) => [row.goalId, row])), commentMap = new Map(comments.map((row) => [row.goalId, row.total]));
  return goals.map((goal) => ({
    id: goal.id, sectionId: goal.sectionId, title: goal.title, description: goal.description, status: goal.status, progress: goal.progress, targetDate: goal.targetDate, doneOn: goal.doneOn, result: goal.result,
    stepsDone: stepMap.get(goal.id)?.done ?? 0, stepsTotal: stepMap.get(goal.id)?.total ?? 0, comments: commentMap.get(goal.id) ?? 0,
    assignees: members.filter((member) => assignments.some((row) => row.goalId === goal.id && row.userId === member.id)),
  }));
}

async function activity(roadmapId: number, goalId: number | null, limit: number): Promise<ActivityView[]> {
  const rows = await db.select({ id: roadmapActivity.id, goalId: roadmapGoals.id, goalTitle: roadmapActivity.goalTitle, currentTitle: roadmapGoals.title, name: users.name, username: users.username, detail: roadmapActivity.detail, createdAt: roadmapActivity.createdAt })
    .from(roadmapActivity)
    .leftJoin(users, eq(users.id, roadmapActivity.userId))
    // Gelöschte Ziele erscheinen weiter mit ihrem damaligen Titel, aber ohne Link.
    .leftJoin(roadmapGoals, and(eq(roadmapGoals.id, roadmapActivity.goalId), isNull(roadmapGoals.deletedAt)))
    .where(and(eq(roadmapActivity.roadmapId, roadmapId), goalId == null ? undefined : eq(roadmapActivity.goalId, goalId)))
    .orderBy(desc(roadmapActivity.createdAt), desc(roadmapActivity.id)).limit(limit);
  return rows.map((row) => ({ id: row.id, goalId: row.goalId, goalTitle: row.currentTitle ?? row.goalTitle, person: row.name || row.username || "Gelöschtes Konto", detail: row.detail, createdAt: formatDateTime(row.createdAt, "medium") }));
}

export type RoadmapDetail = { roadmap: Roadmap; level: RoadmapLevel; owner: string; shared: { people: number; groups: number }; sections: SectionView[]; goals: GoalView[]; members: RoadmapPerson[]; activity: ActivityView[] };

export async function loadRoadmap(user: User, id: number): Promise<RoadmapDetail> {
  const { roadmap, level } = await requireRoadmap(user, id);
  const members = await roadmapMembers(roadmap);
  const [sections, goals, entries, grants, [owner]] = await Promise.all([
    sectionsOf(id), goalViews(id, members), activity(id, null, 200),
    db.select({ userId: roadmapAccess.userId }).from(roadmapAccess).where(eq(roadmapAccess.roadmapId, id)),
    db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, roadmap.ownerId)),
  ]);
  return { roadmap, level, owner: owner?.name || owner?.username || "", shared: { people: grants.filter((row) => row.userId != null).length, groups: grants.filter((row) => row.userId == null).length }, sections, goals, members, activity: entries };
}

export type StepView = { id: number; title: string; done: boolean };
export type CommentView = { id: number; body: string; person: string; avatarUrl: string | null; createdAt: string; mine: boolean };

export async function loadGoal(user: User, goalId: number) {
  const valid = Number.isSafeInteger(goalId) && goalId > 0 && goalId <= 2147483647;
  const [goal] = valid ? await db.select().from(roadmapGoals).where(and(eq(roadmapGoals.id, goalId), isNull(roadmapGoals.deletedAt))) : [];
  if (!goal) throw new RoadmapError("Das Ziel ist nicht verfügbar.");
  const { roadmap, level } = await requireRoadmap(user, goal.roadmapId);
  const members = await roadmapMembers(roadmap);
  const [sections, steps, comments, assignments, entries, [creator]] = await Promise.all([
    sectionsOf(roadmap.id),
    db.select({ id: roadmapGoalSteps.id, title: roadmapGoalSteps.title, done: roadmapGoalSteps.done }).from(roadmapGoalSteps).where(eq(roadmapGoalSteps.goalId, goalId)).orderBy(asc(roadmapGoalSteps.position), asc(roadmapGoalSteps.id)),
    db.select({ id: roadmapGoalComments.id, body: roadmapGoalComments.body, createdAt: roadmapGoalComments.createdAt, userId: roadmapGoalComments.userId, name: users.name, username: users.username, avatarPath: users.avatarPath }).from(roadmapGoalComments).leftJoin(users, eq(users.id, roadmapGoalComments.userId)).where(eq(roadmapGoalComments.goalId, goalId)).orderBy(asc(roadmapGoalComments.createdAt), asc(roadmapGoalComments.id)),
    db.select({ userId: roadmapGoalAssignees.userId }).from(roadmapGoalAssignees).where(eq(roadmapGoalAssignees.goalId, goalId)),
    activity(roadmap.id, goalId, 200),
    db.select({ name: users.name, username: users.username }).from(users).where(eq(users.id, goal.createdBy ?? -1)),
  ]);
  return {
    roadmap, level, goal, sections, steps: steps satisfies StepView[], members, activity: entries, creator: creator?.name || creator?.username || null,
    assigneeIds: members.filter((member) => assignments.some((row) => row.userId === member.id)).map((member) => member.id),
    comments: comments.map((row): CommentView => ({ id: row.id, body: row.body, person: row.name || row.username || "Gelöschtes Konto", avatarUrl: row.avatarPath && row.userId ? `/api/avatar/${row.userId}` : null, createdAt: formatDateTime(row.createdAt, "medium"), mine: row.userId === user.id })),
  };
}

export type RoadmapTile = { id: number; name: string; description: string | null; startsOn: string | null; endsOn: string | null; level: RoadmapLevel; owner: string; own: boolean; shared: boolean; progress: RoadmapProgress; overdue: number };

/** Kacheln der Übersicht und der Startseite in der persönlichen Reihenfolge. */
export async function loadRoadmapTiles(user: User): Promise<RoadmapTile[]> {
  const rows = await sortByPersonalOrder("roadmap", user.id, await accessibleRoadmaps(user));
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id), today = todayInBerlin();
  const [goals, grants, owners] = await Promise.all([
    db.select({ roadmapId: roadmapGoals.roadmapId, status: roadmapGoals.status, progress: roadmapGoals.progress, targetDate: roadmapGoals.targetDate, endsOn: roadmapSections.endsOn }).from(roadmapGoals).leftJoin(roadmapSections, eq(roadmapSections.id, roadmapGoals.sectionId)).where(and(inArray(roadmapGoals.roadmapId, ids), isNull(roadmapGoals.deletedAt))),
    db.selectDistinct({ roadmapId: roadmapAccess.roadmapId }).from(roadmapAccess).where(inArray(roadmapAccess.roadmapId, ids)),
    db.select({ id: users.id, name: users.name, username: users.username }).from(users).where(inArray(users.id, rows.map((row) => row.ownerId))),
  ]);
  const sharedIds = new Set(grants.map((row) => row.roadmapId)), ownerNames = new Map(owners.map((row) => [row.id, row.name || row.username]));
  return rows.map((row) => {
    const own = goals.filter((goal) => goal.roadmapId === row.id);
    return { id: row.id, name: row.name, description: row.description, startsOn: row.startsOn, endsOn: row.endsOn, level: row.level, owner: ownerNames.get(row.ownerId) ?? "", own: row.ownerId === user.id, shared: sharedIds.has(row.id), progress: progressOf(own), overdue: own.filter((goal) => isOverdue(goal, goal, today)).length };
  });
}

export type MyGoal = { id: number; roadmapId: number; roadmapName: string; sectionName: string | null; title: string; status: GoalStatus; progress: number; due: string | null; exact: boolean; stepsDone: number; stepsTotal: number };

/** Offene Ziele, für die die Person verantwortlich ist (nur aus aktuell sichtbaren Vorhaben). */
export async function loadMyGoals(user: User): Promise<MyGoal[]> {
  const plans = new Map((await accessibleRoadmaps(user)).map((row) => [row.id, row.name]));
  if (!plans.size) return [];
  const rows = await db.select({
    id: roadmapGoals.id, roadmapId: roadmapGoals.roadmapId, title: roadmapGoals.title, status: roadmapGoals.status, progress: roadmapGoals.progress, targetDate: roadmapGoals.targetDate, sectionName: roadmapSections.name, endsOn: roadmapSections.endsOn,
    stepsTotal: sql<number>`(select count(*)::int from ${roadmapGoalSteps} where ${roadmapGoalSteps.goalId} = ${roadmapGoals.id})`,
    stepsDone: sql<number>`(select count(*)::int from ${roadmapGoalSteps} where ${roadmapGoalSteps.goalId} = ${roadmapGoals.id} and ${roadmapGoalSteps.done})`,
  }).from(roadmapGoals)
    .innerJoin(roadmapGoalAssignees, and(eq(roadmapGoalAssignees.goalId, roadmapGoals.id), eq(roadmapGoalAssignees.userId, user.id)))
    .leftJoin(roadmapSections, eq(roadmapSections.id, roadmapGoals.sectionId))
    .where(and(inArray(roadmapGoals.roadmapId, [...plans.keys()]), isNull(roadmapGoals.deletedAt), inArray(roadmapGoals.status, ["planned", "active"])))
    .orderBy(asc(roadmapGoals.position), asc(roadmapGoals.id));
  return rows.map(({ targetDate, endsOn, ...row }) => ({ ...row, roadmapName: plans.get(row.roadmapId) ?? "", due: dueDate({ targetDate }, { endsOn }), exact: targetDate != null }))
    .sort((a, b) => a.roadmapName.localeCompare(b.roadmapName, "de") || (a.due ?? "9999").localeCompare(b.due ?? "9999"));
}
