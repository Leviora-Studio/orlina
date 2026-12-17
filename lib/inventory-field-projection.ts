// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { conditionLabel } from "@/lib/inventory-condition";

export type DisplayAvailability = "available" | "lent" | "not_lendable" | "unavailable";

/**
 * Verfügbarkeitstext für Exporte, wie die Ansicht: „entliehen" erst, wenn keine Einheit
 * mehr frei ist. Zustand und Entleihbarkeit nur bei sichtbarem Feld, sonst neutral.
 */
export function inventoryAvailabilityText(it: { condition: string; availability: "available" | "lent" | "not_lendable" }, visible: ReadonlySet<string>): string {
  if (it.condition !== "active") return visible.has("condition") ? conditionLabel(it.condition) : "nicht verfügbar";
  if (it.availability === "not_lendable") return visible.has("lendable") ? "nicht entleihbar" : "nicht verfügbar";
  return it.availability === "lent" ? "entliehen" : "verfügbar";
}

/**
 * Client-Projektion der Verfügbarkeit für Liste und Detailansicht:
 * - ohne sichtbares Feld „availability“ → null (keine Werte serialisieren)
 * - bei ausgeblendetem „condition“ bzw. „lendable“ → neutrales „unavailable“ („nicht verfügbar“)
 *   statt Rückschluss auf Zustand oder Entleihbarkeit.
 */
export function projectDisplayAvailability(
  it: { condition: string; availability: "available" | "lent" | "not_lendable" },
  visible: ReadonlySet<string>,
): DisplayAvailability | null {
  if (!visible.has("availability")) return null;
  if (it.condition !== "active") return visible.has("condition") ? null : "unavailable";
  if (it.availability === "not_lendable") return visible.has("lendable") ? "not_lendable" : "unavailable";
  return it.availability;
}

/** Maskiert ausgeblendete Inventarfelder inkl. Zustand, Entleihbarkeit und Verfügbarkeit für Client-Props. */
export function maskInventoryItemDetail<
  T extends {
    condition: string;
    lendable: boolean;
    availability: "available" | "lent" | "not_lendable";
    availableQuantity: number;
    lentQuantity?: number;
    loanStatusId?: number | null;
    loanStatusName?: string | null;
  },
>(
  item: T,
  visible: ReadonlySet<string>,
  canEdit: boolean,
): Omit<
  T,
  | "condition"
  | "lendable"
  | "availability"
  | "availableQuantity"
  | "lentQuantity"
  | "loanStatusId"
  | "loanStatusName"
> & {
  condition: T["condition"] | null;
  lendable: boolean | null;
  availability: DisplayAvailability | null;
  availableQuantity: number | null;
  lentQuantity: number | null;
} {
  const masked = maskHiddenInventoryFields(item, visible);
  const {
    condition: maskedCondition,
    lendable: maskedLendable,
    availability: _maskedAvailability,
    availableQuantity: maskedAvailableQuantity,
    lentQuantity: maskedLentQuantity,
    loanStatusId: _retiredLoanStatusId,
    loanStatusName: _retiredLoanStatusName,
    ...rest
  } = masked;
  void _maskedAvailability;
  void _retiredLoanStatusId;
  void _retiredLoanStatusName;
  return {
    ...rest,
    condition: visible.has("condition") ? maskedCondition : null,
    lendable: visible.has("lendable") ? maskedLendable : null,
    availability: projectDisplayAvailability(item, visible),
    availableQuantity: visible.has("availability") || canEdit ? maskedAvailableQuantity : null,
    lentQuantity:
      maskedLentQuantity === undefined
        ? null
        : visible.has("availability") || canEdit
          ? maskedLentQuantity
          : null,
  };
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
