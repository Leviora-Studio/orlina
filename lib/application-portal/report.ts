// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Antragsdeckblatt für Exporte und Reports (docs/ANTRAGSPORTAL_PLAN.md, Phase 10):
// Reihenfolge Deckblatt → Antragsbescheid → eingereichter Antrag.
import { formatCents } from "@/lib/money";
import { currentVersion, itemTotals, versionItems, versionPayload } from "@/lib/application-portal/versions";
import type { Card } from "@/lib/db/schema";

const day = (value: string) => value ? value.split("-").reverse().join(".") : "—";

/** Faktenzeilen des Antragsdeckblatts, null für Karten ohne Portal-Antrag. */
export async function portalCoverRows(card: Pick<Card, "id" | "number" | "title" | "lockedAt" | "applicationDecision" | "decidedAt" | "withdrawnAt">): Promise<[string, string][] | null> {
  const version = await currentVersion(card.id);
  if (!version) return null;
  const payload = versionPayload(version), totals = itemTotals(await versionItems(version.id));
  const decision = card.applicationDecision === "approved" ? "Angenommen" : card.applicationDecision === "rejected" ? "Abgelehnt" : "Noch nicht entschieden";
  return [
    ["Antragsnummer", card.number ?? "Ohne Antragsnummer"],
    ["Fassung", `${version.version} vom ${version.submittedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}`],
    ["Titel", card.title],
    ["Antragsteller/in", payload.applicant.name],
    ["Antragsgegenstand", [payload.event.title, payload.event.date && day(payload.event.date), payload.event.place, payload.event.participants && `${payload.event.participants} Personen erwartet`].filter(Boolean).join(", ")],
    ["Anlage A (Rechnung)", `beantragt ${formatCents(totals.a.requested)}, genehmigt ${formatCents(totals.a.approved)}`],
    ["Anlage B (Quittung)", `beantragt ${formatCents(totals.b.requested)}, genehmigt ${formatCents(totals.b.approved)}`],
    ["Gesamt", `beantragt ${formatCents(totals.total.requested)}, genehmigt ${formatCents(totals.total.approved)}`],
    ["Entscheidung", card.withdrawnAt ? "Zurückgezogen" : `${decision}${card.decidedAt ? ` (${card.decidedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })})` : ""}${card.applicationDecision && !card.lockedAt ? " – Bescheid: Entwurf, noch nicht freigegeben" : ""}`],
  ];
}
