// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { Milestone, Plus } from "lucide-react";
import { RoadmapGrid } from "@/components/roadmaps/RoadmapGrid";
import { EmptyState } from "@/components/ui/EmptyState";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";
import { todayInBerlin } from "@/lib/dates";
import { loadRoadmapTiles } from "@/lib/roadmaps/query";

export const metadata = { title: "Vorhaben — Orlina" };

export default async function RoadmapsPage() {
  const user = await requireUser();
  const tiles = await loadRoadmapTiles(user), today = todayInBerlin();
  const past = tiles.filter((tile) => tile.endsOn != null && tile.endsOn < today), current = tiles.filter((tile) => !past.includes(tile));
  const create = <Link href="/intern/vorhaben/neu" className="btn-primary"><Icon icon={Plus} />Neues Vorhaben</Link>;
  return (
    <div className="space-y-6">
      <PageHeader className="!mb-0" title="Vorhaben" description="Ziele über einen längeren Zeitraum planen, allein oder gemeinsam, zum Beispiel für eine Legislatur." actions={tiles.length > 0 && create} />
      {!tiles.length && <div className="card"><EmptyState icon={Milestone} title="Noch kein Vorhaben" description="Halte fest, was du oder dein Gremium in den nächsten Monaten erreichen wollt, und behalte im Blick, wie weit ihr seid." action={create} /></div>}
      {current.length > 0 && <RoadmapGrid tiles={current} />}
      {past.length > 0 && <section className="space-y-3"><div><h2 className="text-xl font-bold text-primary">Vergangene Vorhaben</h2><p className="mt-0.5 text-small text-muted">Ihr Zeitraum ist vorbei. Duplizieren hilft beim Start in die nächste Runde.</p></div><RoadmapGrid tiles={past} dndId="dnd-roadmaps-past" label="Vergangene Vorhaben" /></section>}
    </div>
  );
}
