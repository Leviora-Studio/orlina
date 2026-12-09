// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getPublicResolution } from "@/lib/resolutions/query";
import { getRegister, registerLevel } from "@/lib/resolutions/access";
import { PageHeader } from "@/components/ui/PageHeader";
import { ResolutionDetail } from "@/components/resolutions/ResolutionDetail";

export const metadata = { title: "Beschluss — Orlina" };

/** Öffentliche Fassung eines Beschlusses im internen Gesamtregister. */
export default async function InternalTotalResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const row = await getPublicResolution(Number((await params).id));
  if (!row) notFound();
  const register = await getRegister(row.resolution.registerId);
  const canOpen = register ? !!(await registerLevel(user, register)) : false;
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={row.resolution.title}
        breadcrumbs={[{ label: "Beschlussregister", href: "/intern/beschlussregister" }, { label: "Gesamtregister", href: "/intern/beschlussregister/gesamt" }, { label: row.resolution.number }]}
        meta={<span className="tabular-nums">{row.resolution.number} · {row.registerName}</span>}
        actions={canOpen ? <Link href={`/intern/beschlussregister/beschluss/${row.resolution.id}`} className="btn-secondary">Im Unterregister öffnen</Link> : undefined}
      />
      <ResolutionDetail resolution={row.resolution} registerName={row.registerName} />
    </div>
  );
}
