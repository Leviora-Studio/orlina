// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { Settings } from "lucide-react";
import { DuplicateButton } from "@/components/roadmaps/DuplicateButton";
import { PdfExportButton } from "@/components/roadmaps/PdfExportButton";
import { RoadmapProgressBar } from "@/components/roadmaps/parts";
import { RoadmapView } from "@/components/roadmaps/RoadmapView";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";
import { todayInBerlin } from "@/lib/dates";
import { allows } from "@/lib/roadmaps/access";
import { formatPeriod, isOverdue, progressOf, progressText } from "@/lib/roadmaps/model";
import { orNotFound } from "@/lib/roadmaps/page";
import { loadRoadmap } from "@/lib/roadmaps/query";
import { timelineRange } from "@/lib/roadmaps/timeline";

export const metadata = { title: "Vorhaben — Orlina" };

export default async function RoadmapPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { roadmap, level, owner, shared, sections, goals, members, activity } = await orNotFound(loadRoadmap(user, Number((await params).id)));
  const today = todayInBerlin(), progress = progressOf(goals), period = formatPeriod(roadmap.startsOn, roadmap.endsOn);
  const overdue = goals.filter((goal) => isOverdue(goal, sections.find((section) => section.id === goal.sectionId), today)).length;
  const parts = [shared.people && `${shared.people} ${shared.people === 1 ? "Person" : "Personen"}`, shared.groups && `${shared.groups} ${shared.groups === 1 ? "Gruppe" : "Gruppen"}`].filter(Boolean);
  const own = roadmap.ownerId === user.id, slim = { id: roadmap.id, name: roadmap.name, startsOn: roadmap.startsOn, endsOn: roadmap.endsOn };
  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Vorhaben", href: "/intern/vorhaben" }, { label: roadmap.name }]}
        title={roadmap.name}
        badges={level === "read" && <Badge>Nur lesend</Badge>}
        description={roadmap.description && <p className="whitespace-pre-line break-words">{roadmap.description}</p>}
        meta={<>{period && <span>{period}</span>}{!own && <span>Von {owner}</span>}<span>{parts.length ? `Geteilt mit ${parts.join(" und ")}` : "Nicht geteilt"}</span></>}
        actions={<>
          <PdfExportButton roadmapId={roadmap.id} hasTimeline={timelineRange(roadmap, sections, goals) != null} />
          <DuplicateButton roadmap={slim} />
          {level === "manage" && <Link href={`/intern/vorhaben/${roadmap.id}/einstellungen`} className="btn-secondary px-3 lg:px-4" aria-label="Einstellungen" title="Einstellungen"><Icon icon={Settings} /><span className="hidden lg:inline">Einstellungen</span></Link>}
        </>}
      />
      {goals.length > 0 && <div className="mb-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm"><span className="font-semibold text-primary">{progress.total > 0 && <>{progress.percent} % · </>}{progressText(progress)}</span><span className="text-small text-muted">{progress.active} in Arbeit · {progress.planned} geplant{overdue > 0 && <> · <span className="font-medium text-danger-700">{overdue} überfällig</span></>}</span></div>
        <RoadmapProgressBar progress={progress} />
      </div>}
      <RoadmapView roadmap={slim} userId={user.id} sections={sections} goals={goals} members={members} activity={activity} canEdit={allows(level, "write")} today={today} />
    </div>
  );
}
