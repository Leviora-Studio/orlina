// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getResolutionForUser } from "@/lib/resolutions/detail";
import { resolutionMeetingChoices } from "@/lib/resolutions/meetings";
import { PageHeader } from "@/components/ui/PageHeader";
import { ResolutionForm } from "@/components/resolutions/ResolutionForm";
import { updateResolutionAction } from "../../../actions";

export const metadata = { title: "Beschluss bearbeiten — Orlina" };

export default async function EditResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const data = await getResolutionForUser(user, Number((await params).id)).catch(() => null);
  if (!data || data.level !== "write") notFound();
  const { resolution, register } = data;
  const meetings = await resolutionMeetingChoices(user);
  const text = (value: number | null) => (value == null ? "" : String(value));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Beschluss bearbeiten"
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: register.name, href: `/intern/beschlussregister/${register.id}` }, { label: resolution.number, href: `/intern/beschlussregister/beschluss/${resolution.id}` }, { label: "Bearbeiten" }]}
        meta={<span className="tabular-nums">{resolution.number} · Die Beschlussnummer ist fest vergeben und nicht änderbar.</span>}
      />
      <section className="card p-5 sm:p-6">
        <ResolutionForm
          key={resolution.revision}
          action={updateResolutionAction.bind(null, resolution.id, resolution.revision)}
          initial={{
            title: resolution.title, body: resolution.body, decidedOn: resolution.decidedOn ?? "", meetingId: resolution.meetingId,
            meetingLabel: resolution.meetingLabel ?? "", votesYes: text(resolution.votesYes), votesNo: text(resolution.votesNo),
            votesAbstain: text(resolution.votesAbstain), effectiveFrom: resolution.effectiveFrom ?? "", isPublic: resolution.isPublic, internalNote: resolution.internalNote ?? "",
          }}
          meetings={meetings}
          submit="Änderungen speichern"
          cancelHref={`/intern/beschlussregister/beschluss/${resolution.id}`}
        />
      </section>
    </div>
  );
}
