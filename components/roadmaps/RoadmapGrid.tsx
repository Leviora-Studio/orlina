// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { ArrowRight, Clock, Milestone, UsersRound } from "lucide-react";
import { reorderRoadmapsAction } from "@/app/intern/actions";
import { SortableCardGrid } from "@/components/SortableCardGrid";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { formatPeriod, progressText } from "@/lib/roadmaps/model";
import type { RoadmapTile } from "@/lib/roadmaps/query";
import { RoadmapProgressBar } from "./parts";

function Tile({ tile }: { tile: RoadmapTile }) {
  const period = formatPeriod(tile.startsOn, tile.endsOn);
  return (
    <Link href={`/intern/vorhaben/${tile.id}`} className="card group flex h-full flex-col p-5 transition-[border-color,box-shadow,transform] duration-fast group-hover:-translate-y-0.5 group-hover:border-brand-300/90 group-hover:shadow-md">
      <div className="flex items-start gap-3 pr-8">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70"><Icon icon={Milestone} size={20} /></span>
        <div className="min-w-0">
          <h3 className="break-words text-base font-semibold text-primary transition-colors group-hover:text-brand-700">{tile.name}</h3>
          <p className="mt-0.5 line-clamp-2 break-words text-small text-muted">{period || tile.description || "Ohne festen Zeitraum"}</p>
        </div>
      </div>
      <div className="mt-4">
        <RoadmapProgressBar progress={tile.progress} />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-small text-secondary">
          <span>{progressText(tile.progress)}{tile.progress.total > 0 && <> · <span className="font-semibold tabular-nums text-primary">{tile.progress.percent} %</span></>}</span>
          {tile.overdue > 0 && <Badge tone="danger" icon={Clock}>{tile.overdue} überfällig</Badge>}
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-xs text-muted">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          {tile.own ? (tile.shared ? <><Icon icon={UsersRound} size={14} />Von dir geteilt</> : "Nur für dich") : <span className="truncate">Von {tile.owner}{tile.level === "read" ? " · nur lesend" : ""}</span>}
        </span>
        <span className="inline-flex items-center gap-1 font-medium text-link">Öffnen <Icon icon={ArrowRight} size={14} /></span>
      </div>
    </Link>
  );
}

/** Persönlich sortierbare Kacheln (Übersicht und Startseite). */
export function RoadmapGrid({ tiles, dndId = "dnd-roadmaps", label = "Deine Vorhaben" }: { tiles: RoadmapTile[]; dndId?: string; label?: string }) {
  return <SortableCardGrid dndId={dndId} label={label} action={reorderRoadmapsAction} className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" items={tiles.map((tile) => ({ id: tile.id, label: tile.name, node: <Tile tile={tile} /> }))} />;
}
