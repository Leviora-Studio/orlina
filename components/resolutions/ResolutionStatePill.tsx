// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { StatusPill } from "@/components/ui/Badge";

const de = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : "");

/** Gültigkeit eines Beschlusses: in Kraft, künftig in Kraft, befristet oder außer Kraft. */
export function ResolutionStatePill({ state, row }: { state: "active" | "upcoming" | "repealed" | "expiring"; row: { effectiveFrom: string | null; repealedOn: string | null } }) {
  if (state === "repealed") return <StatusPill tone="neutral">Außer Kraft seit {de(row.repealedOn)}</StatusPill>;
  if (state === "upcoming") return <StatusPill tone="brand">In Kraft ab {de(row.effectiveFrom)}</StatusPill>;
  if (state === "expiring") return <StatusPill tone="warning">Außer Kraft ab {de(row.repealedOn)}</StatusPill>;
  return <StatusPill tone="success">In Kraft</StatusPill>;
}
