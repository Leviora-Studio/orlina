// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPublicResolution, resolutionState } from "@/lib/resolutions/query";
import { getRegister, registerLevel } from "@/lib/resolutions/access";
import { PageHeader } from "@/components/ui/PageHeader";
import { formatResolutionDate, ResolutionDetail } from "@/components/resolutions/ResolutionDetail";
import { ResolutionStatePill } from "@/components/resolutions/ResolutionStatePill";

export const metadata = { title: "Beschluss — Orlina" };

/** Öffentliche Fassung eines Beschlusses im internen Gesamtregister. */
export default async function InternalTotalResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const row = await getPublicResolution(Number((await params).id));
  if (!row) notFound();
  const register = await getRegister(row.resolution.registerId);
  const canOpen = register ? !!(await registerLevel(user, register)) : false;
  return (
    <div className="mx-auto max-w-detail">
      <PageHeader
        title={row.resolution.title}
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: "Gesamtregister", href: "/intern/beschlussregister/gesamt" }, { label: row.resolution.number }]}
        badges={<ResolutionStatePill state={resolutionState(row.resolution)} row={row.resolution} />}
        meta={<>
          <span className="font-semibold tabular-nums text-brand-700">{row.resolution.number}</span>
          <span>{row.registerName}</span>
          {formatResolutionDate(row.resolution.decidedOn) && <span className="tabular-nums">beschlossen am {formatResolutionDate(row.resolution.decidedOn)}</span>}
        </>}
        actions={canOpen ? <Link href={`/intern/beschlussregister/beschluss/${row.resolution.id}`} className="btn-secondary">Im Unterregister öffnen</Link> : undefined}
      />
      <ResolutionDetail resolution={row.resolution} registerName={row.registerName} />
    </div>
  );
}
