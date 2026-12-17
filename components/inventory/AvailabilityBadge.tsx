// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { ArrowRightLeft, Ban, CircleCheck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { DisplayAvailability } from "@/lib/inventory-field-projection";

function fmtDate(s: string | null): string {
  if (!s) return "";
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}

/**
 * Automatischer Verfügbarkeits-Status eines Gegenstands — nicht entleihbar /
 * verfügbar / entliehen (bis Datum). Wird intern und öffentlich verwendet
 * (DESIGN.md §6.5: success / warning / neutral mit Icon).
 */
export function AvailabilityBadge({
  availability,
  until,
}: {
  availability: DisplayAvailability;
  until: string | null;
}) {
  if (availability === "unavailable") {
    return <Badge tone="neutral" icon={Ban}>nicht verfügbar</Badge>;
  }
  if (availability === "not_lendable") {
    return <Badge tone="neutral" icon={Ban}>nicht entleihbar</Badge>;
  }
  if (availability === "lent") {
    return (
      <Badge tone="warning" icon={ArrowRightLeft}>
        entliehen{until ? ` bis ${fmtDate(until)}` : ""}
      </Badge>
    );
  }
  return <Badge tone="success" icon={CircleCheck}>verfügbar</Badge>;
}

/** Mengen-Verfügbarkeit „A von B verfügbar" (Stückzahl > 1), tabellarische Ziffern. */
export function QuantityAvailabilityBadge({
  available,
  total,
  availability,
}: {
  available: number;
  total: number;
  availability?: DisplayAvailability;
}) {
  const tone = available > 0 ? "success" : availability === "not_lendable" || availability === "unavailable" ? "neutral" : "warning";
  return (
    <Badge
      tone={tone}
      icon={tone === "success" ? CircleCheck : tone === "neutral" ? Ban : ArrowRightLeft}
      className="tabular-nums"
    >
      {available} von {total} verfügbar
    </Badge>
  );
}
