// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { ChevronRight, Package } from "lucide-react";
import { getPublicInventoryBoards } from "@/lib/inventory-public";
import { PublicNav } from "@/components/PublicNav";
import { Icon } from "@/components/ui/Icon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inventar — Ausleihe" };

export default async function PublicInventoryHome() {
  const boards = await getPublicInventoryBoards();

  return (
    <main className="mx-auto max-w-public px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="inventar" />
      <h1 className="text-2xl font-bold tracking-tight text-primary">Inventar &amp; Ausleihe</h1>
      <p className="mb-8 mt-2 max-w-prose text-base text-secondary">
        Stöbere im verfügbaren Inventar und frage einen Gegenstand zur Ausleihe
        an. Nach dem Absenden erhältst du einen Link, über den du den Status
        verfolgen kannst.
      </p>

      {boards.length === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">
          Aktuell ist kein Inventar öffentlich verfügbar.
        </div>
      ) : (
        <div className="space-y-3">
          {boards.map((b) => (
            <Link
              key={b.id}
              href={`/inventar/${b.id}`}
              className="card group flex w-full items-center gap-3.5 p-5 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70">
                <Icon icon={Package} size={20} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-primary transition-colors group-hover:text-brand-700">{b.name}</span>
                {b.description && (
                  <span className="mt-0.5 line-clamp-2 block text-sm text-secondary">
                    {b.description}
                  </span>
                )}
              </span>
              <Icon icon={ChevronRight} className="shrink-0 text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-secondary" />
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
