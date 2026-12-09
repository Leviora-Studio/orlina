// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Client-taugliche Konstanten der Spaltenrollen (ohne Datenbankzugriff).
export const TEMPLATE_ROLES = ["rejected", "withdrawn", "expired", "completed", "receipt_target", "resubmit"] as const;
export type TemplateRole = (typeof TEMPLATE_ROLES)[number];
export const ROLE_LABELS: Record<TemplateRole, string> = {
  rejected: "Abgelehnt",
  withdrawn: "Zurückgezogen",
  expired: "Verfallen",
  completed: "Zahlungen abgeschlossen",
  receipt_target: "Quittungs-Zielspalte",
  resubmit: "Nachreichung",
};

/** Vorschlag einer Rolle anhand des Spaltennamens (Erstell-Dialog). */
export function suggestRole(name: string): TemplateRole | null {
  const value = name.trim().toLocaleLowerCase("de");
  if (value.startsWith("abgelehnt")) return "rejected";
  if (value.startsWith("zurückgezogen")) return "withdrawn";
  if (value.startsWith("verfallen")) return "expired";
  if (value.includes("zahlung") && value.includes("abgeschlossen")) return "completed";
  if (value.startsWith("quittungen erhalten") || value.startsWith("quittung erhalten")) return "receipt_target";
  if (value.includes("nachreichung")) return "resubmit";
  return null;
}
