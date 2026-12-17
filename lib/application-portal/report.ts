// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Antragsdeckblatt für Exporte und Reports (docs/ANTRAGSPORTAL_PLAN.md, Phase 10):
// Reihenfolge Deckblatt → Antragsbescheid → eingereichter Antrag.
import { formatCents } from "@/lib/money";
import { currentVersion, itemTotals, versionItems, versionPayload } from "@/lib/application-portal/versions";
import type { Card } from "@/lib/db/schema";

const day = (value: string) => value ? value.split("-").reverse().join(".") : "—";

/** Faktenzeilen des Antragsdeckblatts, null für Karten ohne Portal-Antrag. `visible`: aktivierte Kartenfelder des Boards. */
export async function portalCoverRows(card: Pick<Card, "id" | "number" | "title" | "lockedAt" | "applicationDecision" | "decidedAt" | "withdrawnAt">, visible: ReadonlySet<string>): Promise<[string, string][] | null> {
  const version = await currentVersion(card.id);
  if (!version) return null;
  const payload = versionPayload(version), totals = itemTotals(await versionItems(version.id));
  const decision = card.applicationDecision === "approved" ? "Angenommen" : card.applicationDecision === "rejected" ? "Abgelehnt" : "Noch nicht entschieden";
  // Card-field projection like the non-portal branch (lib/reports/applications.ts). Applicant, event date and
  // requested amount are fixed fields of application boards; the check keeps them hidden should that change.
  // Annex totals and approved amounts per position belong to the application review that every board reader sees.
  const requested = (cents: number) => visible.has("requested_amount") ? `beantragt ${formatCents(cents)}, ` : "";
  return [
    ["Antragsnummer", !visible.has("number") ? "Nicht freigegeben" : card.number ?? "Ohne Antragsnummer"],
    ["Fassung", `${version.version} vom ${version.submittedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })}`],
    ["Titel", card.title],
    ["Antragsteller/in", visible.has("applicant") ? payload.applicant.name : "Nicht freigegeben"],
    ["Veranstaltung", [payload.event.title, visible.has("event_date") ? day(payload.event.date) : null, payload.event.place, `${payload.event.participants ?? "—"} Personen erwartet`].filter(Boolean).join(", ")],
    ["Anlage A (Rechnung)", `${requested(totals.a.requested)}genehmigt ${formatCents(totals.a.approved)}`],
    ["Anlage B (Quittung)", `${requested(totals.b.requested)}genehmigt ${formatCents(totals.b.approved)}`],
    ["Gesamt", `${requested(totals.total.requested)}genehmigt ${formatCents(totals.total.approved)}`],
    ["Entscheidung", card.withdrawnAt ? "Zurückgezogen" : `${decision}${card.decidedAt ? ` (${card.decidedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" })})` : ""}${card.applicationDecision && !card.lockedAt ? " – Bescheid: Entwurf, noch nicht freigegeben" : ""}`],
  ];
}
