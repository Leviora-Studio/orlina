// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { connection } from "next/server";
import { FileSignature, Landmark, MessageSquareText, Package, type LucideIcon } from "lucide-react";
import { segmentClass, segmentedGroupClass } from "@/components/ui/Segmented";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { portalHref, resolutionsHref } from "@/lib/resolutions/hosts";
import { Icon } from "./ui/Icon";

/**
 * Navigation zwischen den öffentlichen Bereichen (Antrag · Feedback · Inventar ·
 * Beschlussregister), DESIGN.md §4.4: schlanke Kopfzeile mit Logo und
 * Segment-Navigation. Der aktuelle Bereich wird über `current` markiert und nicht
 * verlinkt. Das Beschlussregister erscheint nur, wenn der Admin es öffentlich
 * geschaltet hat; mit eigener Domain (RESOLUTIONS_BASE_URL) zeigen die Links auf die
 * jeweils richtige Domain. Die öffentlichen Seiten haben bewusst keinen Login-Link.
 */
export type PublicArea = "antrag" | "feedback" | "inventar" | "beschluesse";

export async function PublicNav({ current }: { current: PublicArea }) {
  // Liest den Admin-Schalter des Beschlussregisters: immer zur Anfragezeit rendern, nie beim Build.
  await connection();
  const areas: { key: PublicArea; href: string; label: string; icon: LucideIcon }[] = [
    { key: "antrag", href: portalHref("/"), label: "Antrag stellen", icon: FileSignature },
    { key: "feedback", href: portalHref("/feedback"), label: "Feedback geben", icon: MessageSquareText },
    { key: "inventar", href: portalHref("/inventar"), label: "Inventar & Ausleihe", icon: Package },
    ...(current === "beschluesse" || (await resolutionsPublic())
      ? [{ key: "beschluesse" as const, href: resolutionsHref(), label: "Beschlüsse", icon: Landmark }]
      : []),
  ];
  return (
    <header className="mb-10 flex flex-col gap-5 border-b border-subtle pb-6">
      <div className="flex items-center justify-between gap-4">
        <Link
          href={current === "beschluesse" ? resolutionsHref() : portalHref("/")}
          className="-ml-1.5 flex items-center rounded-lg focus-visible:shadow-focus focus-visible:outline-none"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/orlina-logo.svg" alt="Orlina" className="h-11 w-auto" />
        </Link>
        <span className="hidden rounded-full border border-subtle bg-surface px-3 py-1 text-xs font-medium text-muted shadow-xs sm:inline-flex">
          Öffentliches Portal
        </span>
      </div>
      <nav aria-label="Öffentliche Bereiche" className="scrollbar-none -mx-1 overflow-x-auto px-1">
        <div className={segmentedGroupClass}>
          {areas.map((a) =>
            a.key === current ? (
              <span key={a.key} aria-current="page" className={segmentClass(true)}>
                <Icon icon={a.icon} />
                {a.label}
              </span>
            ) : (
              <Link key={a.key} href={a.href} className={segmentClass(false)}>
                <Icon icon={a.icon} className="text-muted" />
                {a.label}
              </Link>
            ),
          )}
        </div>
      </nav>
    </header>
  );
}
