// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Quittungen je Antragsgegenstand (Migration 0135). Antragstellende wählen beim
// Hochladen einer Quittung die betroffenen Positionen; das ist eine Vorsortierung,
// die Board-Schreibende intern jederzeit ändern können – auch auf gesperrten Karten.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachmentItems, attachments, type ApplicationItem } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { currentVersion, versionItems } from "@/lib/application-portal/versions";
import { matchCarriedItems } from "@/lib/application-portal/item-plan";

type Reader = Pick<typeof db, "select">;
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export class ReceiptItemError extends Error {}

/** Auswahl beim Quittungsupload: Positionen „Kauf auf Quittung“ (Anlage B), ohne solche alle Positionen. */
export function receiptCandidates<T extends { annex: "A" | "B" }>(items: T[]): T[] {
  const b = items.filter((item) => item.annex === "B");
  return b.length ? b : items;
}

/** Eingaben zu eindeutigen, gültigen IDs (höchstens 50 wie die Positionen). */
export function parseItemIds(input: unknown): number[] {
  const values = Array.isArray(input) ? input : [];
  if (values.length > 50) throw new ReceiptItemError("Zu viele Antragsgegenstände ausgewählt.");
  const ids = values.map((value) => typeof value === "string" ? Number(value) : value);
  if (ids.some((id) => !Number.isSafeInteger(id) || (id as number) < 1 || (id as number) > 2147483647)) throw new ReceiptItemError("Ungültiger Antragsgegenstand.");
  return [...new Set(ids as number[])];
}

/** Positionen der aktuellen Fassung einer Karte (leer bei Karten ohne Portal-Fassung). */
export async function currentItems(cardId: number, reader: Reader = db): Promise<ApplicationItem[]> {
  const version = await currentVersion(cardId, reader);
  return version ? versionItems(version.id, reader) : [];
}

/**
 * Zuordnung innerhalb einer laufenden Transaktion ersetzen. Nur Positionen der
 * aktuellen Fassung derselben Karte; `required` verlangt mindestens eine Position,
 * sofern die Karte Positionen hat.
 */
export async function replaceReceiptItemsTx(tx: Tx, cardId: number, attachmentId: number, itemIds: number[], required: boolean) {
  const items = await currentItems(cardId, tx);
  if (!items.length) { if (itemIds.length) throw new ReceiptItemError("Dieser Antrag hat keine Antragsgegenstände."); return [] as ApplicationItem[]; }
  if (required && !itemIds.length) throw new ReceiptItemError("Bitte wähle aus, zu welchem Antragsgegenstand die Quittung gehört.");
  const chosen = itemIds.map((id) => items.find((item) => item.id === id));
  if (chosen.some((item) => !item)) throw new ReceiptItemError("Der Antragsgegenstand gehört nicht zur aktuellen Fassung dieses Antrags. Bitte die Seite neu laden.");
  await tx.delete(attachmentItems).where(eq(attachmentItems.attachmentId, attachmentId));
  if (itemIds.length) await tx.insert(attachmentItems).values(itemIds.map((itemId) => ({ attachmentId, itemId, cardId })));
  return chosen as ApplicationItem[];
}

/** Zuordnungen aller Quittungen einer Karte: Anhang-ID → Positions-IDs (aktuelle Fassung). */
export async function receiptItemMap(cardId: number, reader: Reader = db): Promise<Map<number, number[]>> {
  const rows = await reader.select({ attachmentId: attachmentItems.attachmentId, itemId: attachmentItems.itemId })
    .from(attachmentItems).innerJoin(attachments, and(activeRows.attachments, eq(attachments.id, attachmentItems.attachmentId)))
    .where(eq(attachmentItems.cardId, cardId));
  const result = new Map<number, number[]>();
  for (const row of rows) result.set(row.attachmentId, [...(result.get(row.attachmentId) ?? []), row.itemId]);
  return result;
}

/** Neue Fassung: Zuordnungen auf entsprechende Positionen übertragen, sonst entfallen sie. */
export async function carryOverReceiptItemsTx(tx: Tx, cardId: number, oldItems: ApplicationItem[], newItems: ApplicationItem[]) {
  if (!oldItems.length) return;
  const rows = await tx.select().from(attachmentItems).where(and(eq(attachmentItems.cardId, cardId), inArray(attachmentItems.itemId, oldItems.map((item) => item.id))));
  if (!rows.length) return;
  const matches = matchCarriedItems(oldItems, newItems);
  await tx.delete(attachmentItems).where(and(eq(attachmentItems.cardId, cardId), inArray(attachmentItems.itemId, oldItems.map((item) => item.id))));
  const carried = new Map<string, { attachmentId: number; itemId: number; cardId: number }>();
  for (const row of rows) {
    const target = matches.get(row.itemId);
    if (target != null) carried.set(`${row.attachmentId}:${target}`, { attachmentId: row.attachmentId, itemId: target, cardId });
  }
  if (carried.size) await tx.insert(attachmentItems).values([...carried.values()]);
}

/** Beschriftung einer Position für Hinweise und Verlauf. */
export function itemCaption(item: Pick<ApplicationItem, "position" | "label">): string {
  return `Position ${item.position + 1}: ${item.label}`;
}
