// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Sofort sichtbare Platzhalter beim Seitenwechsel im Inventar (loading.tsx),
// damit Navigation ohne spürbare Wartezeit reagiert.

const bar = "animate-pulse rounded-md bg-neutral-100";

function Header({ actions = 0 }: { actions?: number }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="space-y-2.5">
        <div className={`${bar} h-3.5 w-28`} />
        <div className={`${bar} h-7 w-64`} />
      </div>
      <div className="flex gap-2">
        {Array.from({ length: actions }, (_, i) => (
          <div key={i} className={`${bar} h-9 w-28 rounded-lg`} />
        ))}
      </div>
    </div>
  );
}

/** Inventarliste (und Unterseiten des Inventars): Kopf und Tabellenkarte. */
export function InventoryListSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">Inventar wird geladen…</span>
      <Header actions={2} />
      <div className="card overflow-hidden p-0">
        <div className="h-10 border-b bg-sunken" />
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex items-center gap-6 border-b border-subtle px-4 py-3.5 last:border-0">
            <div className={`${bar} h-4 w-56`} />
            <div className={`${bar} h-4 w-20`} />
            <div className={`${bar} h-4 w-24`} />
            <div className={`${bar} ml-auto h-6 w-24`} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Detailseite (Gegenstand, Leihvorgang): Kopf, Hauptspalte, Seitenleiste. */
export function InventoryDetailSkeleton({ aside = true }: { aside?: boolean }) {
  return (
    <div className="mx-auto max-w-detail space-y-6" aria-busy="true" aria-live="polite">
      <span className="sr-only">Wird geladen…</span>
      <Header actions={1} />
      <div className={`grid items-start gap-6 ${aside ? "lg:grid-cols-[minmax(0,1fr)_20rem]" : ""}`}>
        <div className="space-y-6">
          {[0, 1].map((i) => (
            <div key={i} className="card space-y-3 p-5">
              <div className={`${bar} h-5 w-32`} />
              <div className={`${bar} h-9 w-full rounded-lg`} />
              <div className={`${bar} h-12 w-full rounded-lg`} />
            </div>
          ))}
        </div>
        {aside && (
          <div className="card space-y-4 p-5 lg:order-2">
            <div className={`${bar} h-5 w-24`} />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="space-y-1.5">
                <div className={`${bar} h-3 w-20`} />
                <div className={`${bar} h-4 w-36`} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
