// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { Icon } from "@/components/ui/Icon";
import { formatResolutionDate, ResolutionDetail } from "@/components/resolutions/ResolutionDetail";
import { ResolutionStatePill } from "@/components/resolutions/ResolutionStatePill";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { RESOLUTIONS_PATH } from "@/lib/resolutions/hosts";
import { getPublicResolution, resolutionState } from "@/lib/resolutions/query";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const row = (await resolutionsPublic()) ? await getPublicResolution(Number((await params).id)) : null;
  return { title: row ? `${row.resolution.number} — Beschlussregister` : "Beschlussregister" };
}

export default async function PublicResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await resolutionsPublic())) notFound();
  const row = await getPublicResolution(Number((await params).id));
  if (!row) notFound();
  const decided = formatResolutionDate(row.resolution.decidedOn);
  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="beschluesse" />
      <Link href={RESOLUTIONS_PATH} className="mb-4 inline-flex items-center gap-1 text-small text-link hover:underline"><Icon icon={ChevronLeft} size={14} />Zum Beschlussregister</Link>
      <header className="mb-6 border-b border-subtle pb-5">
        <h1 className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 break-words text-2xl font-bold tracking-tight text-primary">
          <span className="min-w-0 break-words">{row.resolution.title}</span>
          <ResolutionStatePill state={resolutionState(row.resolution)} row={row.resolution} />
        </h1>
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-small text-muted">
          <span className="font-semibold tabular-nums text-brand-700">{row.resolution.number}</span>
          <span>{row.registerName}</span>
          {decided && <span className="tabular-nums">beschlossen am {decided}</span>}
        </p>
      </header>
      <ResolutionDetail resolution={row.resolution} registerName={row.registerName} />
    </main>
  );
}
