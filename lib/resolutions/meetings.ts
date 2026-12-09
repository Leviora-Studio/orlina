// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import type { User } from "@/lib/db/schema";
import { accessibleMeetings } from "@/lib/meetings/access";
import { berlinInputDate } from "@/lib/meetings/validation";

/** Sitzungen, die die Person lesen darf, für die Sitzungsauswahl am Beschluss (neueste zuerst). */
export async function resolutionMeetingChoices(user: User) {
  return (await accessibleMeetings(user)).map((meeting) => {
    const date = meeting.startsAt ? berlinInputDate(meeting.startsAt).slice(0, 10) : null;
    return { id: meeting.id, date, label: [meeting.committee, meeting.title, date ? date.split("-").reverse().join(".") : "Termin offen"].join(" · ") };
  });
}
