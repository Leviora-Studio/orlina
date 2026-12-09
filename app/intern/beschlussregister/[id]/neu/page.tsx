// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { requireRegister } from "@/lib/resolutions/access";
import { formatResolutionNumber } from "@/lib/resolutions/numbering";
import { resolutionMeetingChoices } from "@/lib/resolutions/meetings";
import { PageHeader } from "@/components/ui/PageHeader";
import { EMPTY_RESOLUTION, ResolutionForm } from "@/components/resolutions/ResolutionForm";
import { createResolutionAction } from "../../actions";

export const metadata = { title: "Neuer Beschluss — Orlina" };

export default async function NewResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const access = await requireRegister(user, Number((await params).id), "write").catch(() => null);
  if (!access) notFound();
  const { register } = access;
  const meetings = await resolutionMeetingChoices(user);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Neuer Beschluss"
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: register.name, href: `/intern/beschlussregister/${register.id}` }, { label: "Neuer Beschluss" }]}
      />
      <section className="card p-5 sm:p-6">
        <ResolutionForm
          action={createResolutionAction.bind(null, register.id)}
          initial={EMPTY_RESOLUTION}
          meetings={meetings}
          submit="Beschluss anlegen"
          cancelHref={`/intern/beschlussregister/${register.id}`}
          numberPreview={formatResolutionNumber({ prefix: register.numberPrefix, separator: register.numberSeparator, padding: register.numberPadding, code: register.numberCode }, register.numberNext)}
        />
      </section>
    </div>
  );
}
