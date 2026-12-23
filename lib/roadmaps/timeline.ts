// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Reine Geometrie der Zeitstrahl-Ansicht (Prozentwerte innerhalb eines ganzmonatigen Bereichs). */
import { addMonths, dayNumber, GOAL_STATUS_LABELS, isOverdue, type GoalStatus, type GoalView, type SectionView } from "./model";

export type TimelineTick = { left: number; width: number; label: string; year: string; major: boolean };
export type TimelineRange = { startsOn: string; endsOn: string; ticks: TimelineTick[]; years: { left: number; width: number; label: string }[] };

const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const monthStart = (value: string) => `${value.slice(0, 7)}-01`;
/** Obergrenze, damit ein versehentliches Jahr 2926 nicht Tausende Markierungen erzeugt. */
const MAX_MONTHS = 240;

/** Bereich aus Zeitraum, Abschnitten und Terminen; null, solange nirgends ein Datum steht. */
export function timelineRange(period: { startsOn: string | null; endsOn: string | null }, sections: Pick<SectionView, "startsOn" | "endsOn">[], goals: Pick<GoalView, "targetDate">[]): TimelineRange | null {
  const days = [period.startsOn, period.endsOn, ...sections.flatMap((s) => [s.startsOn, s.endsOn]), ...goals.map((g) => g.targetDate)].filter((d): d is string => !!d).sort();
  if (!days.length) return null;
  const startsOn = monthStart(days[0]);
  let next = addMonths(monthStart(days[days.length - 1]), 1);
  // Ein einzelner Monat wäre als Zeitstrahl nicht lesbar: mindestens drei Monate zeigen.
  if (next < addMonths(startsOn, 3)) next = addMonths(startsOn, 3);
  if (next > addMonths(startsOn, MAX_MONTHS)) next = addMonths(startsOn, MAX_MONTHS);
  const first = dayNumber(startsOn), total = dayNumber(next) - first;
  const months: string[] = [];
  for (let month = startsOn; month < next; month = addMonths(month, 1)) months.push(month);
  // Bis zwei Jahre monatlich, danach quartalsweise, bei sehr langen Zeiträumen jährlich.
  const step = months.length <= 24 ? 1 : months.length <= 72 ? 3 : 12;
  const position = (day: string) => ((dayNumber(day) - first) / total) * 100;
  const ticks: TimelineTick[] = [];
  const years = new Map<string, { left: number; end: number }>();
  months.forEach((month) => {
    const left = position(month), after = addMonths(month, 1), end = after >= next ? 100 : position(after);
    const year = month.slice(0, 4), index = Number(month.slice(5, 7)) - 1;
    const entry = years.get(year);
    if (entry) entry.end = end; else years.set(year, { left, end });
    if (index % step === 0) ticks.push({ left, width: end - left, label: MONTHS[index], year, major: index % 3 === 0 });
  });
  return { startsOn, endsOn: next, ticks, years: [...years].map(([label, { left, end }]) => ({ label, left, width: end - left })) };
}

/** Position eines Tages in Prozent, auf den Bereich begrenzt. */
export function dayPosition(range: TimelineRange, day: string): number {
  const first = dayNumber(range.startsOn), total = dayNumber(range.endsOn) - first;
  return Math.min(100, Math.max(0, ((dayNumber(day) - first) / total) * 100));
}

export function isInRange(range: TimelineRange, day: string): boolean {
  return day >= range.startsOn && day < range.endsOn;
}

/** Balken eines Zeitraums (Endtag eingeschlossen); offene Seiten reichen bis zum Rand. */
export function barPosition(range: TimelineRange, startsOn: string | null, endsOn: string | null): { left: number; width: number } | null {
  if (!startsOn && !endsOn) return null;
  const left = startsOn ? dayPosition(range, startsOn) : 0;
  const first = dayNumber(range.startsOn), total = dayNumber(range.endsOn) - first;
  const right = endsOn ? Math.min(100, ((dayNumber(endsOn) + 1 - first) / total) * 100) : 100;
  return { left, width: Math.max(0.5, right - left) };
}

/** Darstellung eines Ziels: Farbe je Status, überfällige Ziele abgesetzt. */
export type GoalLook = GoalStatus | "overdue";
export const GOAL_LOOKS: GoalLook[] = ["planned", "active", "done", "overdue", "dropped"];
export const lookLabel = (look: GoalLook) => (look === "overdue" ? "Überfällig" : GOAL_STATUS_LABELS[look]);
export const lookOf = (goal: GoalView, section: SectionView | null, today: string): GoalLook => (isOverdue(goal, section, today) ? "overdue" : goal.status);

export type TimelineGroup = { section: SectionView | null; title: string; goals: GoalView[] };

/** Zeilen des Zeitstrahls und Ziele ohne jedes Datum; `legend` nennt nur, was vorkommt. */
export function timelineRows(sections: SectionView[], goals: GoalView[], today: string) {
  const byId = new Map(sections.map((section) => [section.id, section]));
  const sectionOf = (goal: GoalView) => (goal.sectionId == null ? null : byId.get(goal.sectionId) ?? null);
  const placed = (goal: GoalView) => { const section = sectionOf(goal); return !!(goal.targetDate || section?.startsOn || section?.endsOn); };
  const shown = goals.filter(placed), single = shown.filter((goal) => !sectionOf(goal));
  const groups: TimelineGroup[] = [
    ...sections.map((section) => ({ section, title: section.name, goals: shown.filter((goal) => goal.sectionId === section.id) })),
    ...(single.length ? [{ section: null, title: sections.length ? "Ohne Abschnitt" : "Ziele", goals: single }] : []),
  ].filter((group) => group.goals.length || group.section?.startsOn || group.section?.endsOn);
  return {
    groups, loose: goals.filter((goal) => !placed(goal)),
    legend: { looks: GOAL_LOOKS.filter((look) => shown.some((goal) => lookOf(goal, sectionOf(goal), today) === look)), exact: shown.some((goal) => goal.targetDate), open: shown.some((goal) => !goal.targetDate) },
  };
}
