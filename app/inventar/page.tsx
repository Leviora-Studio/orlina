// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { getPublicInventoryBoards } from "@/lib/inventory-public";
import { PublicNav } from "@/components/PublicNav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inventar — Ausleihe" };

export default async function PublicInventoryHome() {
  const boards = await getPublicInventoryBoards();

  return (
    <main className="mx-auto max-w-public px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="inventar" />
      <h1 className="text-2xl font-bold text-primary">Inventar &amp; Ausleihe</h1>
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
              className="card flex w-full flex-col gap-1 p-4 transition hover:border-neutral-300"
            >
              <span className="font-semibold text-slate-800">{b.name}</span>
              {b.description && (
                <span className="line-clamp-2 text-sm text-slate-500">
                  {b.description}
                </span>
              )}
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
