// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { EyeOff, Pencil } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { getResolutionForUser } from "@/lib/resolutions/detail";
import { resolutionState } from "@/lib/resolutions/query";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { ResolutionDetail } from "@/components/resolutions/ResolutionDetail";
import { ResolutionStatePill } from "@/components/resolutions/ResolutionStatePill";
import { ValidityControl } from "@/components/resolutions/ValidityControl";
import { CreatedNotice } from "@/components/resolutions/CreatedNotice";
import { deleteResolutionAction, reinstateResolutionAction, repealResolutionAction } from "../../actions";

export const metadata = { title: "Beschluss — Orlina" };

export default async function ResolutionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ neu?: string }> }) {
  const user = await requireUser();
  const data = await getResolutionForUser(user, Number((await params).id)).catch(() => null);
  if (!data) notFound();
  const { resolution, register, level, meetingLink, activity } = data;
  const canWrite = level === "write";
  const created = (await searchParams).neu === "1";
  return (
    <div className="mx-auto max-w-detail">
      <PageHeader
        title={resolution.title}
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: register.name, href: `/intern/beschlussregister/${register.id}` }, { label: resolution.number }]}
        badges={!resolution.isPublic ? <Badge tone="locked" icon={EyeOff}>Nicht öffentlich</Badge> : undefined}
        meta={<span className="tabular-nums">{resolution.number} · {register.name}</span>}
        actions={canWrite ? <Link href={`/intern/beschlussregister/beschluss/${resolution.id}/bearbeiten`} className="btn-primary"><Icon icon={Pencil} />Bearbeiten</Link> : undefined}
      />
      {created && <CreatedNotice number={resolution.number} />}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-5">
          <ResolutionDetail
            resolution={resolution}
            registerName={register.name}
            meeting={resolution.meetingLabel ? (meetingLink ? <Link href={meetingLink} className="text-link hover:underline">{resolution.meetingLabel}</Link> : resolution.meetingLabel) : undefined}
            extra={[
              { label: "Öffentlich", value: resolution.isPublic ? "Ja, im öffentlichen Beschlussregister sichtbar" : "Nein, nur intern" },
              ...(resolution.internalNote ? [{ label: "Interne Notiz", value: <span className="whitespace-pre-wrap">{resolution.internalNote}</span> }] : []),
            ]}
          />
          <section className="card p-5 sm:p-6">
            <h2 className="text-base font-semibold text-primary">Verlauf</h2>
            <ol className="mt-3 space-y-3">
              {activity.map((entry) => (
                <li key={entry.id} className="text-sm">
                  <p className="text-primary">{entry.detail}</p>
                  <p className="text-xs text-muted">{entry.userName || entry.username || "System"} · {formatDateTime(entry.createdAt, "medium")}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <aside className="card h-fit divide-y divide-subtle lg:sticky lg:top-20">
          <div className="space-y-3 p-5">
            <h2 className="text-small font-semibold text-primary">Gültigkeit</h2>
            <ResolutionStatePill state={resolutionState(resolution)} row={resolution} />
            {canWrite ? (
              <ValidityControl repealedOn={resolution.repealedOn} repealNote={resolution.repealNote} repealAction={repealResolutionAction.bind(null, resolution.id, resolution.revision)} reinstateAction={reinstateResolutionAction.bind(null, resolution.id, resolution.revision)} />
            ) : (
              <p className="text-small text-muted">Nur Personen mit Schreibrecht können die Gültigkeit ändern.</p>
            )}
          </div>
          {canWrite && (
            <div className="space-y-3 p-5">
              <h2 className="text-small font-semibold text-danger-800">Beschluss löschen</h2>
              <p className="text-small text-muted">Nur für irrtümlich angelegte Beschlüsse. Aufgehobene Beschlüsse besser außer Kraft setzen, damit sie nachvollziehbar bleiben. Die Nummer wird nicht erneut vergeben; Admins können den Beschluss 30 Tage lang wiederherstellen.</p>
              <DeleteConfirm action={deleteResolutionAction.bind(null, resolution.id, register.id, resolution.revision)} title="Beschluss löschen" buttonLabel="Beschluss löschen" wordInModal message={`Beschluss ${resolution.number} wird in den Papierkorb verschoben und verschwindet sofort aus dem Beschlussregister.`} />
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
