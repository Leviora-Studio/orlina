// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { resolutionActivity, resolutions, users, type User } from "@/lib/db/schema";
import { requireMeeting } from "@/lib/meetings/access";
import { ResolutionError, requireRegister } from "./access";

/** Beschluss für die interne Ansicht samt Unterregister, Zugriffsstufe, Sitzungslink und Verlauf. */
export async function getResolutionForUser(user: User, id: number) {
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw new ResolutionError("Beschluss nicht gefunden.");
  const [resolution] = await db.select().from(resolutions).where(and(eq(resolutions.id, id), isNull(resolutions.deletedAt)));
  if (!resolution) throw new ResolutionError("Beschluss nicht gefunden.");
  const { register, level } = await requireRegister(user, resolution.registerId);
  const meeting = resolution.meetingId ? await requireMeeting(user, resolution.meetingId).catch(() => null) : null;
  const activity = await db
    .select({ id: resolutionActivity.id, type: resolutionActivity.type, detail: resolutionActivity.detail, createdAt: resolutionActivity.createdAt, userName: users.name, username: users.username })
    .from(resolutionActivity)
    .leftJoin(users, eq(users.id, resolutionActivity.userId))
    .where(eq(resolutionActivity.resolutionId, id))
    .orderBy(asc(resolutionActivity.createdAt), asc(resolutionActivity.id));
  return { resolution, register, level, meetingLink: meeting ? `/intern/sitzungen/${meeting.id}` : null, activity };
}
