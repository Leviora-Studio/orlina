// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  inventoryBoardFields,
  inventoryBoards,
  inventoryItems,
  inventoryOverviewConfig,
} from "@/lib/db/schema";
import { maskHiddenInventoryFields } from "@/lib/inventory-field-projection";

/** Singleton-Konfiguration (Mindestpreis in Cent); legt sie bei Bedarf an. */
export async function getOverviewMinPrice(): Promise<number> {
  const [row] = await db
    .select()
    .from(inventoryOverviewConfig)
    .where(eq(inventoryOverviewConfig.id, 1))
    .limit(1);
  if (row) return row.minPrice;
  await db
    .insert(inventoryOverviewConfig)
    .values({ id: 1, minPrice: 0 })
    .onConflictDoNothing();
  return 0;
}

export async function setOverviewMinPrice(
  cents: number,
  writer: Pick<typeof db, "insert"> = db,
): Promise<void> {
  await writer
    .insert(inventoryOverviewConfig)
    .values({ id: 1, minPrice: cents })
    .onConflictDoUpdate({
      target: inventoryOverviewConfig.id,
      set: { minPrice: cents },
    });
}

export async function setBoardInOverview(
  boardId: number,
  include: boolean,
): Promise<void> {
  await db
    .update(inventoryBoards)
    .set({ includeInOverview: include })
    .where(eq(inventoryBoards.id, boardId));
}

export type OverviewItem = {
  itemId: number;
  boardId: number;
  boardName: string;
  number: string | null;
  serialNumber: string | null;
  name: string;
  /** null, wenn das Feld „Zustand“ am jeweiligen Inventar ausgeblendet ist. */
  condition: string | null;
  price: number | null;
  purchaseDate: string | null;
  vendor: string | null;
};

/**
 * Alle Artikel (einzeln, ohne Summe zwischendrin) aus den einbezogenen Boards
 * mit Preis ≥ Mindestpreis. Für das Anlagenverzeichnis (gesetzliche Nachweise).
 * Am jeweiligen Inventar ausgeblendete Felder (Nummer, Seriennummer, Zustand,
 * Preis, Kaufdatum, Händler) werden maskiert; anders als in der operativen
 * Board-Ansicht gilt das hier auch für den Zustand. Der Gesamtwert summiert nur
 * sichtbare Preise (`hiddenPrices` = Anzahl ohne sichtbaren Preis). Die
 * Aufnahme selbst folgt bewusst dem vom Admin festgelegten Kriterium
 * „Preis ≥ Mindestpreis“; ein ausgeblendeter Betrag wird nie ausgegeben.
 */
export async function getOverviewItems(): Promise<{
  items: OverviewItem[];
  total: number;
  hiddenPrices: number;
  minPrice: number;
}> {
  const minPrice = await getOverviewMinPrice();
  const rows = await db
    .select({
      itemId: inventoryItems.id,
      boardId: inventoryItems.boardId,
      boardName: inventoryBoards.name,
      number: inventoryItems.number,
      serialNumber: inventoryItems.serialNumber,
      name: inventoryItems.name,
      condition: inventoryItems.condition,
      price: inventoryItems.price,
      purchaseDate: inventoryItems.purchaseDate,
      vendor: inventoryItems.vendor,
    })
    .from(inventoryItems)
    .innerJoin(
      inventoryBoards,
      trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryItems.boardId)),
    )
    .where(
      trashAnd(activeRows.inventoryItems, and(
        eq(inventoryBoards.includeInOverview, true),
        gte(inventoryItems.price, minPrice),
      )),
    )
    .orderBy(asc(inventoryBoards.name), asc(inventoryItems.name));

  const boardIds = [...new Set(rows.map((r) => r.boardId))];
  const fieldRows = boardIds.length
    ? await db
        .select({ boardId: inventoryBoardFields.boardId, fieldKey: inventoryBoardFields.fieldKey })
        .from(inventoryBoardFields)
        .where(and(inArray(inventoryBoardFields.boardId, boardIds), eq(inventoryBoardFields.visible, true)))
    : [];
  const visible = new Map<number, Set<string>>(boardIds.map((id) => [id, new Set<string>()]));
  for (const f of fieldRows) visible.get(f.boardId)?.add(f.fieldKey);
  const items: OverviewItem[] = rows.map((r) => {
    const shown = visible.get(r.boardId) ?? new Set<string>();
    const masked = maskHiddenInventoryFields(r, shown);
    return { ...masked, condition: shown.has("condition") ? masked.condition : null };
  });
  const total = items.reduce((s, r) => s + (r.price ?? 0), 0);
  const hiddenPrices = items.filter((r) => !visible.get(r.boardId)?.has("price")).length;
  return { items, total, hiddenPrices, minPrice };
}
