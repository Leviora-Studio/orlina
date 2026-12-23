// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and, asc, eq, isNull } from "drizzle-orm";
import { deleteRoadmapAction } from "@/app/intern/vorhaben/actions";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { OwnerSettings } from "@/components/ownership/OwnerSettings";
import { RoadmapAccess } from "@/components/roadmaps/RoadmapAccess";
import { RoadmapGeneralForm } from "@/components/roadmaps/RoadmapForms";
import { AutoSettingsLayout } from "@/components/ui/AutoSettingsLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { groups, roadmapAccess, users } from "@/lib/db/schema";
import { requireRoadmap } from "@/lib/roadmaps/access";
import { orNotFound } from "@/lib/roadmaps/page";

export const metadata = { title: "Vorhaben-Einstellungen — Orlina" };

export default async function RoadmapSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { roadmap } = await orNotFound(requireRoadmap(user, Number((await params).id), "manage"));
  const [grants, people, allGroups] = await Promise.all([
    db.select({ id: roadmapAccess.id, level: roadmapAccess.accessLevel, userId: roadmapAccess.userId, username: users.username, name: users.name, avatarPath: users.avatarPath, groupId: roadmapAccess.groupId, groupName: groups.name })
      .from(roadmapAccess).leftJoin(users, eq(users.id, roadmapAccess.userId)).leftJoin(groups, and(eq(groups.id, roadmapAccess.groupId), isNull(groups.deletedAt))).where(eq(roadmapAccess.roadmapId, roadmap.id)).orderBy(asc(roadmapAccess.id)),
    db.select({ id: users.id, username: users.username, name: users.name }).from(users).where(and(eq(users.isActive, true), eq(users.isSystem, false))).orderBy(asc(users.username)),
    db.select({ id: groups.id, name: groups.name }).from(groups).where(isNull(groups.deletedAt)).orderBy(asc(groups.name)),
  ]);
  const active = grants.filter((row) => row.userId != null || row.groupName != null);
  const rows = active.map((row) => ({ id: row.id, level: row.level, name: row.userId != null ? row.name || row.username || "?" : row.groupName!, avatarUrl: row.userId != null && row.avatarPath ? `/api/avatar/${row.userId}` : null, group: row.userId == null }));
  return (
    <div className="mx-auto max-w-settings pb-2">
      <PageHeader sticky breadcrumbs={[{ label: "Vorhaben", href: "/intern/vorhaben" }, { label: roadmap.name, href: `/intern/vorhaben/${roadmap.id}` }, { label: "Einstellungen" }]} title="Vorhaben-Einstellungen" meta={<span>{roadmap.name}</span>} />
      <AutoSettingsLayout>
        <CollapsibleSection group="Allgemein" title="Allgemein" defaultOpen>
          <RoadmapGeneralForm id={roadmap.id} initial={{ name: roadmap.name, description: roadmap.description ?? "", startsOn: roadmap.startsOn ?? "", endsOn: roadmap.endsOn ?? "" }} />
        </CollapsibleSection>
        <CollapsibleSection group="Zugriff" title="Freigaben" defaultOpen hint={rows.length || undefined}>
          <RoadmapAccess id={roadmap.id} rows={rows}
            users={people.filter((person) => person.id !== roadmap.ownerId && !active.some((row) => row.userId === person.id)).map((person) => ({ value: String(person.id), label: person.name ? `${person.name} (${person.username})` : person.username }))}
            groups={allGroups.filter((group) => !active.some((row) => row.groupId === group.id)).map((group) => ({ value: String(group.id), label: group.name }))} />
        </CollapsibleSection>
        <CollapsibleSection group="Zugriff" title="Eigentum & Löschen" tone="danger">
          <div className="mb-4"><OwnerSettings kind="roadmap" id={roadmap.id} /></div>
          <DeleteConfirm action={deleteRoadmapAction.bind(null, roadmap.id)} confirmName={roadmap.name} buttonLabel="Vorhaben löschen" title={`Vorhaben „${roadmap.name}“ löschen`} message="Das Vorhaben wird mit allen Abschnitten, Zielen und Kommentaren gelöscht." />
        </CollapsibleSection>
      </AutoSettingsLayout>
    </div>
  );
}
