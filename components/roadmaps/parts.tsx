// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { clsx } from "clsx";
import { Avatar } from "@/components/Avatar";
import { StatusPill, type Tone } from "@/components/ui/Badge";
import { GOAL_STATUS_LABELS, goalPercent, progressShares, progressText, type GoalStatus, type RoadmapPerson, type RoadmapProgress } from "@/lib/roadmaps/model";

const STATUS_TONES: Record<GoalStatus, Tone> = { planned: "neutral", active: "brand", done: "success", dropped: "neutral" };

export function GoalStatusPill({ status }: { status: GoalStatus }) {
  return <StatusPill tone={STATUS_TONES[status]} className={status === "dropped" ? "line-through opacity-75" : undefined}>{GOAL_STATUS_LABELS[status]}</StatusPill>;
}

/** Fortschritt des Vorhabens: erreichte Ziele (grün) und begonnene Arbeit (blau) ergeben zusammen den Prozentwert. */
export function RoadmapProgressBar({ progress, className }: { progress: RoadmapProgress; className?: string }) {
  const shares = progressShares(progress);
  return (
    <div role="img" aria-label={`Fortschritt ${progress.percent} %, ${progressText(progress)}`} className={clsx("flex h-2 overflow-hidden rounded-full bg-neutral-200", className)}>
      <span className="h-full bg-success-600 transition-[width] duration-base" style={{ width: `${shares.done}%` }} />
      <span className="h-full bg-brand-500 transition-[width] duration-base" style={{ width: `${shares.open}%` }} />
    </div>
  );
}

/** Fortschritt eines einzelnen Ziels; verworfene Ziele haben keinen. */
export function GoalPercent({ goal, className }: { goal: { status: GoalStatus; progress: number }; className?: string }) {
  if (goal.status === "dropped") return <span className={className} />;
  const percent = goalPercent(goal);
  return (
    <span className={clsx("flex items-center gap-2", className)} title="Fortschritt">
      <span aria-hidden className="h-1.5 min-w-6 flex-1 overflow-hidden rounded-full bg-neutral-200"><span className={clsx("block h-full rounded-full", percent === 100 ? "bg-success-600" : "bg-brand-500")} style={{ width: `${percent}%` }} /></span>
      <span className="w-9 shrink-0 text-right text-xs tabular-nums text-secondary"><span className="sr-only">Fortschritt </span>{percent} %</span>
    </span>
  );
}

export const personName = (person: Pick<RoadmapPerson, "name" | "username">) => person.name || person.username;

export function PersonStack({ people, size = 24 }: { people: RoadmapPerson[]; size?: number }) {
  if (!people.length) return null;
  const names = people.map(personName).join(", ");
  return (
    <span className="flex shrink-0 -space-x-1.5" role="img" aria-label={`Verantwortlich: ${names}`} title={`Verantwortlich: ${names}`}>
      {people.slice(0, 3).map((person) => <span key={person.id} className="rounded-full ring-2 ring-surface"><Avatar username={personName(person)} src={person.avatarUrl} size={size} /></span>)}
      {people.length > 3 && <span className="flex items-center justify-center rounded-full bg-neutral-150 text-2xs font-semibold text-secondary ring-2 ring-surface" style={{ width: size, height: size }}>+{people.length - 3}</span>}
    </span>
  );
}
