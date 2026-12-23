// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import Link from "next/link";
import { clsx } from "clsx";
import { CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDay, formatPeriod, goalPercent, type GoalView, type SectionView } from "@/lib/roadmaps/model";
import { barPosition, dayPosition, isInRange, lookLabel, lookOf, timelineRange, timelineRows, type GoalLook, type TimelineRange } from "@/lib/roadmaps/timeline";

/** Eine Farbe je Status, gleich für Raute und Balken; die Form zeigt nur, wie genau der Termin ist. */
const COLOR: Record<GoalLook, string> = { planned: "bg-neutral-400", active: "bg-brand-600", done: "bg-success-600", dropped: "bg-neutral-300", overdue: "bg-danger-600" };
const ROW = "md:grid md:grid-cols-[15rem_minmax(0,1fr)]";

/** Hintergrund einer Zeile: Monatslinien und „Heute“. */
function Grid({ range, today }: { range: TimelineRange; today: string }) {
  return <>{range.ticks.map((tick) => <span key={`${tick.year}-${tick.label}`} aria-hidden className={clsx("absolute inset-y-0 w-px", tick.major ? "bg-neutral-200" : "hidden bg-neutral-100 sm:block")} style={{ left: `${tick.left}%` }} />)}
    {isInRange(range, today) && <span aria-hidden className="absolute inset-y-0 w-0.5 bg-danger-500/70" style={{ left: `${dayPosition(range, today)}%` }} />}</>;
}

function GoalLine({ goal, section, range, today, roadmapId }: { goal: GoalView; section: SectionView | null; range: TimelineRange; today: string; roadmapId: number }) {
  const look = lookOf(goal, section, today), overdue = look === "overdue";
  const bar = goal.targetDate ? null : barPosition(range, section?.startsOn ?? null, section?.endsOn ?? null);
  const left = goal.targetDate ? dayPosition(range, goal.targetDate) : 0;
  const when = goal.targetDate ? `Termin ${formatDay(goal.targetDate)}` : `im Abschnitt ${section?.name ?? ""}`;
  return (
    <Link href={`/intern/vorhaben/${roadmapId}/ziel/${goal.id}`} title={`${goal.title} · ${lookLabel(look)}${goal.status === "dropped" ? "" : ` · ${goalPercent(goal)} %`} · ${when}`} className={clsx(ROW, "group block border-t border-subtle/70 transition-colors duration-fast hover:bg-surface-hover focus-visible:bg-selected focus-visible:outline-none")}>
      <span className="flex min-w-0 items-baseline justify-between gap-2 px-4 pt-2 text-small md:py-2 md:pr-3">
        <span className={clsx("min-w-0 md:truncate", goal.status === "dropped" ? "text-muted line-through" : "text-primary group-hover:text-brand-700")}>{goal.title}</span>
        {goal.status !== "dropped" && <span className="shrink-0 text-xs tabular-nums text-muted">{goalPercent(goal)} %</span>}
        <span className="sr-only">, {lookLabel(look)}, {when}</span>
      </span>
      <span className="relative mx-4 block h-7 md:ml-0 md:h-auto md:min-h-9">
        <Grid range={range} today={today} />
        {bar ? <span aria-hidden className={clsx("absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full", COLOR[look])} style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />
          : <><span aria-hidden className={clsx("absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[2px] ring-2 ring-surface", COLOR[look])} style={{ left: `${left}%` }} />
            <span aria-hidden className={clsx("absolute top-1/2 -translate-y-1/2 whitespace-nowrap bg-surface/85 px-1 text-2xs tabular-nums", overdue ? "font-semibold text-danger-700" : "text-muted")} style={left > 75 ? { right: `calc(${100 - left}% + 10px)` } : { left: `calc(${left}% + 10px)` }}>{goal.targetDate && formatDay(goal.targetDate)}</span></>}
      </span>
    </Link>
  );
}

/** Farbe und Form getrennt erklärt; aufgeführt wird nur, was gerade zu sehen ist. */
function Legend({ looks, exact, open, today }: { looks: GoalLook[]; exact: boolean; open: boolean; today: boolean }) {
  const list = "flex flex-wrap items-center gap-x-4 gap-y-1.5", item = "inline-flex items-center gap-1.5", title = "font-semibold text-secondary";
  if (!looks.length && !today) return null;
  return (
    <div className="flex flex-col gap-2 border-t border-subtle px-4 py-3 text-xs text-muted lg:flex-row lg:justify-between lg:gap-6">
      {looks.length > 0 && <div className={list}><span className={title}>Farbe</span>{looks.map((look) => <span key={look} className={item}><span aria-hidden className={clsx("h-2.5 w-2.5 rounded-full", COLOR[look])} />{lookLabel(look)}</span>)}</div>}
      <div className={list}>
        {looks.length > 0 && <span className={title}>Form</span>}
        {exact && <span className={item}><span aria-hidden className="h-2.5 w-2.5 rotate-45 rounded-[2px] border-[1.5px] border-neutral-500" />Genauer Termin</span>}
        {open && <span className={item}><span aria-hidden className="h-2 w-6 rounded-full border-[1.5px] border-neutral-500" />Irgendwann im Abschnitt</span>}
        {today && <span className={item}><span aria-hidden className="h-3 w-0.5 bg-danger-500/70" />Heute</span>}
      </div>
    </div>
  );
}

export function Timeline({ roadmapId, period, sections, goals, today }: { roadmapId: number; period: { startsOn: string | null; endsOn: string | null }; sections: SectionView[]; goals: GoalView[]; today: string }) {
  const range = timelineRange(period, sections, goals);
  if (!range) return <div className="card"><EmptyState icon={CalendarDays} title="Noch nichts auf dem Zeitstrahl" description="Sobald das Vorhaben, ein Abschnitt oder ein Ziel ein Datum hat, erscheint es hier." /></div>;
  const { groups, loose, legend } = timelineRows(sections, goals, today);
  return (
    <div className="space-y-4">
      <div className="card overflow-hidden" role="group" aria-label="Zeitstrahl">
        <div className={clsx(ROW, "bg-sunken/55")}>
          <span className="hidden md:block" />
          <div aria-hidden className="relative mx-4 h-11 md:ml-0">
            {range.years.map((year) => <span key={year.label} className="absolute top-1.5 truncate border-l border-neutral-300 pl-1.5 text-xs font-semibold text-primary" style={{ left: `${year.left}%`, width: `${year.width}%` }}>{year.label}</span>)}
            {range.ticks.map((tick) => <span key={`${tick.year}-${tick.label}`} className={clsx("absolute bottom-1 pl-1.5 text-2xs text-muted", !tick.major && "hidden lg:block")} style={{ left: `${tick.left}%` }}>{tick.label}</span>)}
          </div>
        </div>
        {groups.map((group) => {
          const bar = barPosition(range, group.section?.startsOn ?? null, group.section?.endsOn ?? null);
          return (
            <div key={group.section?.id ?? "none"} role="group" aria-label={group.title}>
              <div className={clsx(ROW, "border-t border-subtle bg-surface-hover")}>
                <div className="min-w-0 px-4 pt-2 md:py-2"><p className="break-words text-small font-semibold text-primary">{group.title}</p>{group.section && <p className="text-xs text-muted">{formatPeriod(group.section.startsOn, group.section.endsOn)}</p>}</div>
                <div className="relative mx-4 h-6 md:ml-0 md:h-auto">{bar && <span aria-hidden className="absolute inset-y-0 bg-neutral-150" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}<Grid range={range} today={today} /></div>
              </div>
              {group.goals.map((goal) => <GoalLine key={goal.id} goal={goal} section={group.section} range={range} today={today} roadmapId={roadmapId} />)}
            </div>
          );
        })}
        <Legend {...legend} today={isInRange(range, today)} />
      </div>
      {loose.length > 0 && <section className="card p-4" aria-label="Ziele ohne Datum">
        <h2 className="text-sm font-semibold text-primary">Ohne Datum</h2>
        <p className="mt-0.5 text-small text-muted">Diese Ziele haben weder einen Termin noch einen Abschnitt mit Zeitraum.</p>
        <ul className="mt-2 space-y-1">{loose.map((goal) => <li key={goal.id}><Link href={`/intern/vorhaben/${roadmapId}/ziel/${goal.id}`} className="break-words text-sm text-link hover:underline">{goal.title}</Link></li>)}</ul>
      </section>}
    </div>
  );
}
