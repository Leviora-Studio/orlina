// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { conditionLabel } from "@/lib/inventory-condition";

/**
 * Verfügbarkeitstext für Exporte, wie die Ansicht: „entliehen" erst, wenn keine Einheit
 * mehr frei ist. Zustand und Entleihbarkeit nur bei sichtbarem Feld, sonst neutral.
 */
export function inventoryAvailabilityText(it: { condition: string; availability: "available" | "lent" | "not_lendable" }, visible: ReadonlySet<string>): string {
  if (it.condition !== "active") return visible.has("condition") ? conditionLabel(it.condition) : "nicht verfügbar";
  if (it.availability === "not_lendable") return visible.has("lendable") ? "nicht entleihbar" : "nicht verfügbar";
  return it.availability === "lent" ? "entliehen" : "verfügbar";
}

/** Mask optional item metadata before sending client props or search data.
 * Stock/condition/availability remain operational inputs to the loan controls.
 */
export function maskHiddenInventoryFields<T extends object>(item: T, visible: ReadonlySet<string>): T {
  const result = { ...item } as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    group: ["groupName"], number: ["number"], serial_number: ["serialNumber"],
    category: ["categoryIds", "categoryNames"], location: ["locationId", "locationName"],
    condition: ["conditionNote"], current_holder: ["activeBorrower", "activeUntil"],
    price: ["price"], purchase_date: ["purchaseDate"], vendor: ["vendor"], notes: ["notes"],
  };
  for (const [field, keys] of Object.entries(fields)) {
    if (visible.has(field)) continue;
    for (const key of keys) if (key in result) result[key] = key === "categoryIds" || key === "categoryNames" ? [] : null;
  }
  return result as T;
}
