// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { isDbId } from "@/lib/db-id";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { inventoryBoards, type InventoryBoard } from "@/lib/db/schema";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import {
  getInventoryOptions,
  listInventoryItems,
  type InventoryAvailability,
} from "@/lib/inventory-items";

// Öffentlich zeigbare Felder — bewusste Whitelist. NICHT enthalten: Inventar-/
// Seriennummer, Standort, Preis, Händler, Kaufdatum, Belege, „aktuell bei"
// (Person) und Verträge. Die Verfügbarkeit (verfügbar / entliehen bis) wird
// immer angezeigt.
export const PUBLIC_INVENTORY_FIELD_KEYS = ["category"] as const;

export type PublicInventoryItem = {
  id: number;
  name: string;
  groupName: string | null; // Sammel-/Stückzahl-Gruppe (mehrere gleiche Stücke)
  quantity: number; // Gesamtstückzahl (Mengen-Gegenstand: >1)
  availableQuantity: number; // aktuell verfügbare Menge (quantity − verliehen)
  categoryIds: number[];
  categoryNames: string[];
  availability: InventoryAvailability; // available | lent (nie not_lendable öffentlich)
  lentUntil: string | null; // nur das Enddatum — KEINE Person
};

export type PublicOpt = { id: number; name: string };

export async function getPublicInventoryBoards(): Promise<InventoryBoard[]> {
  return db
    .select()
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.isPublic, true)))
    .orderBy(asc(inventoryBoards.name));
}

/** Ob Obergruppen-Anfragen (`?group=`) für dieses Inventar zulässig sind. */
export async function publicGroupsEnabled(boardId: number): Promise<boolean> {
  return (await getVisibleInventoryFieldKeys(boardId)).has("group");
}

export async function getPublicInventoryBoardById(
  boardId: number,
): Promise<InventoryBoard | undefined> {
  if (!isDbId(boardId)) return undefined;
  const [row] = await db
    .select()
    .from(inventoryBoards)
    .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, boardId)))
    .limit(1);
  return row && row.isPublic ? row : undefined;
}

/**
 * Öffentliche Item-Liste eines freigegebenen Boards: nur Whitelist-Felder, der
 * Entleihstatus reduziert auf „verfügbar / entliehen bis <Datum>" (ohne Person).
 */
export async function getPublicBoardData(boardId: number): Promise<{
  publicFields: string[];
  items: PublicInventoryItem[];
  options: { category: PublicOpt[] };
}> {
  const [visible, full, options] = await Promise.all([
    getVisibleInventoryFieldKeys(boardId),
    listInventoryItems(boardId),
    getInventoryOptions(boardId),
  ]);
  const publicFields = PUBLIC_INVENTORY_FIELD_KEYS.filter((k) =>
    visible.has(k),
  );
  // Öffentlich nur aktive, entleihbare Gegenstände (defekt/verloren = Archiv).
  const items: PublicInventoryItem[] = full
    .filter((it) => it.lendable && it.condition === "active")
    .map((it) => ({
      id: it.id,
      name: it.name,
      // Obergruppen nur, wenn das Feld am Inventar aktiviert ist — sonst
      // erscheinen die Stücke einzeln (wie intern, maskHiddenInventoryFields).
      groupName: visible.has("group") ? it.groupName : null,
      quantity: it.quantity,
      availableQuantity: it.availableQuantity,
      categoryIds: publicFields.includes("category") ? it.categoryIds : [],
      categoryNames: publicFields.includes("category") ? it.categoryNames : [],
      availability: it.availability,
      lentUntil: it.activeUntil,
    }));
  const toOpts = (rows: { id: number; name: string }[]) =>
    rows.map((r) => ({ id: r.id, name: r.name }));
  const categoryIds = new Set(items.flatMap(item => item.categoryIds));
  return {
    publicFields,
    items,
    // Internal-only/unused options must not reach public search or client props.
    options: { category: toOpts(options.category.filter(option => categoryIds.has(option.id))) },
  };
}
