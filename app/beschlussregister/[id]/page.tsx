// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { Icon } from "@/components/ui/Icon";
import { ResolutionDetail } from "@/components/resolutions/ResolutionDetail";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { RESOLUTIONS_PATH } from "@/lib/resolutions/hosts";
import { getPublicResolution } from "@/lib/resolutions/query";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const row = (await resolutionsPublic()) ? await getPublicResolution(Number((await params).id)) : null;
  return { title: row ? `${row.resolution.number} — Beschlussregister` : "Beschlussregister" };
}

export default async function PublicResolutionPage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await resolutionsPublic())) notFound();
  const row = await getPublicResolution(Number((await params).id));
  if (!row) notFound();
  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="beschluesse" /><div className="max-w-public">
      <Link href={RESOLUTIONS_PATH} className="mb-4 inline-flex items-center gap-1 text-small text-link hover:underline"><Icon icon={ChevronLeft} size={14} />Zum Beschlussregister</Link>
      <h1 className="mb-1 break-words text-2xl font-bold text-primary">{row.resolution.title}</h1>
      <p className="mb-6 text-small tabular-nums text-muted">{row.resolution.number} · {row.registerName}</p>
      <ResolutionDetail resolution={row.resolution} registerName={row.registerName} />
    </div></main>
  );
}
