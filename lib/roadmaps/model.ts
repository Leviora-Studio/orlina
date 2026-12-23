// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Vorhaben: gemeinsame, reine Fachregeln für Server, Browser und PDF
 * (Status, Fortschritt, Fälligkeit, Abschnittsvorschläge, Datumsverschiebung).
 */

export const GOAL_STATUSES = ["planned", "active", "done", "dropped"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  planned: "Geplant",
  active: "In Arbeit",
  done: "Erreicht",
  dropped: "Verworfen",
};

export const GOAL_STATUS_OPTIONS = GOAL_STATUSES.map((value) => ({ value, label: GOAL_STATUS_LABELS[value] }));

export function isGoalStatus(value: unknown): value is GoalStatus {
  return typeof value === "string" && (GOAL_STATUSES as readonly string[]).includes(value);
}

export const MAX_SECTIONS = 60;
export const MAX_GOALS = 500;
export const MAX_STEPS = 100;

export type RoadmapPerson = { id: number; username: string; name: string | null; avatarUrl: string | null };

export type SectionView = { id: number; name: string; startsOn: string | null; endsOn: string | null };

export type GoalView = {
  id: number;
  sectionId: number | null;
  title: string;
  description: string | null;
  status: GoalStatus;
  progress: number;
  targetDate: string | null;
  doneOn: string | null;
  result: string | null;
  stepsDone: number;
  stepsTotal: number;
  comments: number;
  assignees: RoadmapPerson[];
};

export type ActivityView = { id: number; goalId: number | null; goalTitle: string | null; person: string; detail: string; createdAt: string };

/** `percent`: Durchschnitt aller nicht verworfenen Ziele; `openWork`: Summe der Prozente noch nicht erreichter Ziele. */
export type RoadmapProgress = { total: number; done: number; active: number; planned: number; dropped: number; openWork: number; percent: number };

/** Erreicht zählt immer als 100 %, sonst gilt der von Hand eingetragene Wert. */
export function goalPercent(goal: { status: GoalStatus; progress: number }): number {
  return goal.status === "done" ? 100 : goal.progress;
}

/** Verworfene Ziele zählen nicht mit: Der Fortschritt bezieht sich auf das, was noch gelten soll. */
export function progressOf(goals: Iterable<{ status: GoalStatus; progress: number }>): RoadmapProgress {
  const result: RoadmapProgress = { total: 0, done: 0, active: 0, planned: 0, dropped: 0, openWork: 0, percent: 0 };
  for (const goal of goals) {
    result[goal.status]++;
    if (goal.status === "dropped") continue;
    result.total++;
    if (goal.status !== "done") result.openWork += goal.progress;
  }
  // Abgerundet, damit 100 % erst erscheint, wenn wirklich alles fertig ist.
  if (result.total) result.percent = Math.floor((result.done * 100 + result.openWork) / result.total);
  return result;
}

export function progressText(progress: RoadmapProgress): string {
  if (progress.total === 0) return progress.dropped ? "Alle Ziele verworfen" : "Noch keine Ziele";
  return `${progress.done} von ${progress.total} ${progress.total === 1 ? "Ziel" : "Zielen"} erreicht`;
}

/** Breiten des Fortschrittsbalkens: erreichte Ziele und begonnene Arbeit ergeben zusammen den Gesamtwert. */
export function progressShares(progress: RoadmapProgress): { done: number; open: number } {
  return progress.total ? { done: (progress.done / progress.total) * 100, open: progress.openWork / progress.total } : { done: 0, open: 0 };
}

/** Spätester Zeitpunkt eines Ziels: eigener Termin, sonst das Ende seines Abschnitts. */
export function dueDate(goal: { targetDate: string | null }, section: { endsOn: string | null } | null | undefined): string | null {
  return goal.targetDate ?? section?.endsOn ?? null;
}

/** Offen (geplant oder in Arbeit) und Termin bzw. Abschnittsende vorbei. */
export function isOverdue(goal: { status: GoalStatus; targetDate: string | null }, section: { endsOn: string | null } | null | undefined, today: string): boolean {
  if (goal.status === "done" || goal.status === "dropped") return false;
  const due = dueDate(goal, section);
  return due != null && due < today;
}

export function formatDay(value: string): string {
  return value.split("-").reverse().join(".");
}

/** „01.10.2026 – 31.03.2027“, „ab …“, „bis …“ oder leer. */
export function formatPeriod(startsOn: string | null, endsOn: string | null): string {
  if (startsOn && endsOn) return startsOn === endsOn ? formatDay(startsOn) : `${formatDay(startsOn)} – ${formatDay(endsOn)}`;
  if (startsOn) return `ab ${formatDay(startsOn)}`;
  if (endsOn) return `bis ${formatDay(endsOn)}`;
  return "";
}

// --- Kalenderrechnung mit reinen Tagesangaben (UTC, keine Sommerzeitsprünge) ---

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value && value >= "1900-01-01" && value <= "9998-12-31";
}

const DAY_MS = 86_400_000;
export function dayNumber(value: string): number {
  return Math.round(Date.parse(`${value}T00:00:00Z`) / DAY_MS);
}
export function dayFromNumber(value: number): string {
  return new Date(value * DAY_MS).toISOString().slice(0, 10);
}
export function addDays(value: string, days: number): string {
  return dayFromNumber(dayNumber(value) + days);
}
const pad = (value: number) => String(value).padStart(2, "0");
const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1;
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

/** Ganze Monate addieren. Monatsletzte bleiben Monatsletzte (28.02. + 1 Monat = 31.03.). */
export function addMonths(value: string, months: number): string {
  const index = monthIndex(value) + months;
  const year = Math.floor(index / 12), month = index - year * 12;
  const day = Number(value.slice(8, 10));
  const isLast = day === daysInMonth(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1);
  const last = daysInMonth(year, month);
  return `${year}-${pad(month + 1)}-${pad(isLast ? last : Math.min(day, last))}`;
}

/**
 * Verschiebt Termine so, dass `from` auf `to` fällt. Liegen beide auf demselben
 * Tag im Monat, wird um ganze Monate verschoben (aus 31.03. wird wieder 31.03.),
 * sonst um Tage.
 */
export function dateShifter(from: string, to: string): (value: string) => string {
  if (from.slice(8) === to.slice(8)) {
    const months = monthIndex(to) - monthIndex(from);
    return (value) => addMonths(value, months);
  }
  const days = dayNumber(to) - dayNumber(from);
  return (value) => addDays(value, days);
}

// --- Abschnittsvorschläge beim Anlegen ---

export const SECTION_PRESETS = ["none", "semester", "quarter", "year"] as const;
export type SectionPreset = (typeof SECTION_PRESETS)[number];
export const SECTION_PRESET_OPTIONS: { value: SectionPreset; label: string }[] = [
  { value: "none", label: "Keine, ich lege sie selbst an" },
  { value: "semester", label: "Semester" },
  { value: "quarter", label: "Quartale" },
  { value: "year", label: "Kalenderjahre" },
];

export type SectionDraft = { name: string; startsOn: string; endsOn: string };

/** Kalenderabschnitt, in dem `day` liegt. Semester: Sommer April–September, Winter Oktober–März. */
function presetPeriod(preset: Exclude<SectionPreset, "none">, day: string): SectionDraft {
  const year = Number(day.slice(0, 4)), month = Number(day.slice(5, 7));
  if (preset === "year") return { name: String(year), startsOn: `${year}-01-01`, endsOn: `${year}-12-31` };
  if (preset === "quarter") {
    const quarter = Math.ceil(month / 3), last = quarter * 3;
    return { name: `${quarter}. Quartal ${year}`, startsOn: `${year}-${pad(last - 2)}-01`, endsOn: `${year}-${pad(last)}-${pad(daysInMonth(year, last - 1))}` };
  }
  if (month >= 4 && month <= 9) return { name: `Sommersemester ${year}`, startsOn: `${year}-04-01`, endsOn: `${year}-09-30` };
  const first = month >= 10 ? year : year - 1;
  return { name: `Wintersemester ${first}/${pad((first + 1) % 100)}`, startsOn: `${first}-10-01`, endsOn: `${first + 1}-03-31` };
}

/** Abschnitte für einen Zeitraum; der erste und letzte werden auf den Zeitraum gekürzt. */
export function suggestSections(preset: SectionPreset, startsOn: string | null, endsOn: string | null): SectionDraft[] {
  if (preset === "none" || !startsOn || !endsOn || startsOn > endsOn) return [];
  const result: SectionDraft[] = [];
  let day = startsOn;
  while (day <= endsOn && result.length < MAX_SECTIONS) {
    const period = presetPeriod(preset, day);
    result.push({ name: period.name, startsOn: period.startsOn < startsOn ? startsOn : period.startsOn, endsOn: period.endsOn > endsOn ? endsOn : period.endsOn });
    day = addDays(period.endsOn, 1);
  }
  return result;
}
