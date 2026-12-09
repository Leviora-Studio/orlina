// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { InventoryAvailability } from "@/lib/inventory-items";

function fmtDate(s: string | null): string {
  if (!s) return "";
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}

/**
 * Automatischer Verfügbarkeits-Status eines Gegenstands — nicht entleihbar /
 * verfügbar / entliehen (bis Datum). Wird intern und öffentlich verwendet.
 */
export function AvailabilityBadge({
  availability,
  until,
}: {
  availability: InventoryAvailability;
  until: string | null;
}) {
  if (availability === "not_lendable") {
    return (
      <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">
        nicht entleihbar
      </span>
    );
  }
  if (availability === "lent") {
    return (
      <span className="inline-flex h-6 items-center rounded-md bg-warning-50 px-2 text-xs font-medium text-warning-800 ring-1 ring-inset ring-warning-200">
        entliehen{until ? ` bis ${fmtDate(until)}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex h-6 items-center rounded-md bg-success-50 px-2 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200">
      verfügbar
    </span>
  );
}
