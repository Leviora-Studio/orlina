// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { EyeOff, Lock, Pencil } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { getResolutionForUser } from "@/lib/resolutions/detail";
import { resolutionState } from "@/lib/resolutions/query";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { formatResolutionDate, ResolutionDetail } from "@/components/resolutions/ResolutionDetail";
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
  const decided = formatResolutionDate(resolution.decidedOn);
  return (
    <div className="mx-auto max-w-detail">
      <PageHeader
        title={resolution.title}
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: register.name, href: `/intern/beschlussregister/${register.id}` }, { label: resolution.number }]}
        badges={<>
          <ResolutionStatePill state={resolutionState(resolution)} row={resolution} />
          {!resolution.isPublic && <Badge tone="locked" icon={EyeOff}>Nicht öffentlich</Badge>}
        </>}
        meta={<>
          <span className="font-semibold tabular-nums text-brand-700">{resolution.number}</span>
          <span>{register.name}</span>
          {decided && <span className="tabular-nums">beschlossen am {decided}</span>}
        </>}
        actions={canWrite ? <Link href={`/intern/beschlussregister/beschluss/${resolution.id}/bearbeiten`} className="btn-primary"><Icon icon={Pencil} />Bearbeiten</Link> : undefined}
      />
      {created && <CreatedNotice number={resolution.number} />}
      <ResolutionDetail
        resolution={resolution}
        registerName={register.name}
        meeting={resolution.meetingLabel ? (meetingLink ? <Link href={meetingLink} className="text-link hover:underline">{resolution.meetingLabel}</Link> : resolution.meetingLabel) : undefined}
        extra={[{ label: "Öffentlich", value: resolution.isPublic ? "Ja, im öffentlichen Beschlussregister sichtbar" : "Nein, nur intern", wide: true }]}
        secondary={
          <section className="card p-5" aria-labelledby="resolution-history-title">
            <h2 id="resolution-history-title" className="text-small font-semibold text-primary">Verlauf</h2>
            <ol className="mt-3 space-y-3 border-l border-subtle pl-4">
              {activity.map((entry) => (
                <li key={entry.id} className="relative text-sm before:absolute before:-left-[21px] before:top-1.5 before:h-2 before:w-2 before:rounded-full before:bg-neutral-300 before:ring-2 before:ring-surface">
                  <p className="break-words text-secondary">{entry.detail}</p>
                  <p className="text-xs text-muted">{entry.userName || entry.username || "System"} · {formatDateTime(entry.createdAt, "medium")}</p>
                </li>
              ))}
            </ol>
          </section>
        }
        aside={<>
          <section className="card space-y-3 p-5">
            <h2 className="text-small font-semibold text-primary">Gültigkeit ändern</h2>
            {canWrite ? (
              <ValidityControl repealedOn={resolution.repealedOn} repealNote={resolution.repealNote} repealAction={repealResolutionAction.bind(null, resolution.id, resolution.revision)} reinstateAction={reinstateResolutionAction.bind(null, resolution.id, resolution.revision)} />
            ) : (
              <p className="text-small text-muted">Nur Personen mit Schreibrecht können die Gültigkeit ändern.</p>
            )}
          </section>
          {canWrite && (
            <section className="card space-y-3 p-5">
              <h2 className="text-small font-semibold text-danger-800">Beschluss löschen</h2>
              <p className="text-small text-muted">Nur für irrtümlich angelegte Beschlüsse. Aufgehobene Beschlüsse besser außer Kraft setzen, damit sie nachvollziehbar bleiben. Die Nummer wird nicht erneut vergeben; Admins können den Beschluss 30 Tage lang wiederherstellen.</p>
              <DeleteConfirm action={deleteResolutionAction.bind(null, resolution.id, register.id, resolution.revision)} title="Beschluss löschen" buttonLabel="Beschluss löschen" buttonClassName="btn-danger-outline w-full" wordInModal message={`Beschluss ${resolution.number} wird in den Papierkorb verschoben und verschwindet sofort aus dem Beschlussregister.`} />
            </section>
          )}
        </>}
      >
        {resolution.internalNote && (
          <section className="rounded-xl border border-warning-200/90 bg-warning-50/70 px-5 py-4" aria-labelledby="resolution-note-title">
            <h2 id="resolution-note-title" className="flex items-center gap-1.5 text-small font-semibold text-warning-800"><Icon icon={Lock} size={14} />Interne Notiz <span className="font-normal">· nie öffentlich</span></h2>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-sm text-primary">{resolution.internalNote}</p>
          </section>
        )}
      </ResolutionDetail>
    </div>
  );
}
