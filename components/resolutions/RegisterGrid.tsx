// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { and, count, inArray, isNull } from "drizzle-orm";
import { ChevronRight } from "lucide-react";
import { db } from "@/lib/db";
import { resolutions, type User } from "@/lib/db/schema";
import { accessibleRegisters } from "@/lib/resolutions/access";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { SortableCardGrid } from "@/components/SortableCardGrid";
import { sortByPersonalOrder } from "@/lib/board-order";
import { reorderResolutionRegistersAction } from "@/app/intern/actions";

/** Freigegebene Unterregister (Admin-Reihenfolge, persönliche Reihenfolge hat Vorrang) samt Beschlussanzahl. */
export async function loadRegisterTiles(user: User) {
  const registers = await sortByPersonalOrder("resolution_register", user.id, await accessibleRegisters(user));
  const counts = registers.length
    ? new Map((await db.select({ id: resolutions.registerId, total: count() }).from(resolutions).where(and(isNull(resolutions.deletedAt), inArray(resolutions.registerId, registers.map((r) => r.id)))).groupBy(resolutions.registerId)).map((row) => [row.id, row.total]))
    : new Map<number, number>();
  return { registers, counts };
}

type Tiles = Awaited<ReturnType<typeof loadRegisterTiles>>;

/** Sortierbare Kacheln der Unterregister (Übersicht und Startseite). */
export function RegisterGrid({ registers, counts }: Tiles) {
  return <SortableCardGrid
            dndId="dnd-resolution-registers"
            label="Deine Unterregister"
            action={reorderResolutionRegistersAction}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
            items={registers.map((register) => ({ id: register.id, label: register.name, node: (
              <Link key={register.id} href={`/intern/beschlussregister/${register.id}`} className="card group flex h-full flex-col gap-2 p-5 transition-[border-color,box-shadow,transform] duration-fast group-hover:-translate-y-0.5 group-hover:border-brand-300/90 group-hover:shadow-md">
                <span className="flex items-start justify-between gap-2 pr-8">
                  <span className="min-w-0 break-words font-semibold text-primary transition-colors group-hover:text-brand-700">{register.name}</span>
                  <Icon icon={ChevronRight} className="mt-0.5 shrink-0 text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-secondary" />
                </span>
                {register.description && <span className="line-clamp-2 text-small text-secondary">{register.description}</span>}
                <span className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-subtle pt-3">
                  <span className="text-small tabular-nums text-muted">{counts.get(register.id) ?? 0} {(counts.get(register.id) ?? 0) === 1 ? "Beschluss" : "Beschlüsse"}</span>
                  <Badge tone={register.level === "write" ? "brand" : "neutral"}>{register.level === "write" ? "Lesen und schreiben" : "Lesen"}</Badge>
                </span>
              </Link>
            ) }))}
          />;
}
