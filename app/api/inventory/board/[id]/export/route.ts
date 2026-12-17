// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { getCurrentUser } from "@/lib/auth";
import {
  canAccessInventoryBoard,
  getInventoryBoardById,
} from "@/lib/inventory";
import {
  listInventoryItems,
  type InventoryItemView,
} from "@/lib/inventory-items";
import { conditionLabel } from "@/lib/inventory-condition";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import { maskHiddenInventoryFields } from "@/lib/inventory-field-projection";
import { contentDisposition } from "@/lib/attachments";
import { buildCsv } from "@/lib/csv";
import { rateLimit } from "@/lib/rate-limit";
import { TABLE_EXPORT_RATE_LIMIT } from "@/lib/export-download";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function euro(cents: number | null): string {
  return cents == null ? "" : (cents / 100).toFixed(2).replace(".", ",");
}

function availabilityText(it: InventoryItemView): string {
  if (it.condition !== "active") return conditionLabel(it.condition);
  if (!it.lendable) return "nicht entleihbar";
  return it.activeBorrower != null ? "entliehen" : "verfügbar";
}

type Row = InventoryItemView & { availabilityText: string };

/** Sortierungen; jede gehört zu einem Feld, das am Board aktiviert sein muss. */
const COMPARATORS: Record<string, { field: string | null; cmp: (a: Row, b: Row) => number }> = {
  name: { field: null, cmp: (a, b) => a.name.localeCompare(b.name, "de") },
  number: { field: "number", cmp: (a, b) => (a.number ?? "").localeCompare(b.number ?? "", "de") },
  category: {
    field: "category",
    cmp: (a, b) => (a.categoryNames[0] ?? "").localeCompare(b.categoryNames[0] ?? "", "de"),
  },
  location: {
    field: "location",
    cmp: (a, b) => (a.locationName ?? "").localeCompare(b.locationName ?? "", "de"),
  },
  price: { field: "price", cmp: (a, b) => (b.price ?? -1) - (a.price ?? -1) }, // teuerste zuerst
  purchase_date: {
    field: "purchase_date",
    cmp: (a, b) => (a.purchaseDate ?? "").localeCompare(b.purchaseDate ?? ""),
  },
  condition: { field: "condition", cmp: (a, b) => a.condition.localeCompare(b.condition) },
};

/** Spalten des Exports: Bezeichnung immer, alles andere nur bei aktiviertem Feld. */
const COLUMNS: { field: string | null; header: string; value: (it: Row) => string | null }[] = [
  { field: "number", header: "Inventarnummer", value: (it) => it.number },
  { field: "serial_number", header: "Seriennummer", value: (it) => it.serialNumber },
  { field: null, header: "Bezeichnung", value: (it) => it.name },
  { field: "category", header: "Kategorien", value: (it) => it.categoryNames.join(", ") },
  { field: "location", header: "Standort", value: (it) => it.locationName },
  { field: "condition", header: "Zustand", value: (it) => conditionLabel(it.condition) },
  { field: "lendable", header: "Entleihbar", value: (it) => (it.lendable ? "ja" : "nein") },
  { field: "availability", header: "Verfügbarkeit", value: (it) => it.availabilityText },
  { field: "current_holder", header: "Aktuell bei", value: (it) => it.activeBorrower },
  { field: "price", header: "Einzelpreis (EUR)", value: (it) => euro(it.price) },
  { field: "purchase_date", header: "Kaufdatum", value: (it) => it.purchaseDate },
  { field: "vendor", header: "Händler", value: (it) => it.vendor },
  { field: "notes", header: "Notizen", value: (it) => it.notes },
];

/** CSV-Export der gesamten Inventarliste eines Boards (nach Sortierung).
 * Ausgeblendete Felder werden weder exportiert noch zum Sortieren verwendet. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  // Wie die übrigen Tabellenexporte: je Person begrenzt.
  if (!rateLimit(`table-export:${user.id}`, TABLE_EXPORT_RATE_LIMIT.limit, TABLE_EXPORT_RATE_LIMIT.windowMs)) {
    return new Response("Zu viele Exporte in kurzer Zeit. Bitte kurz warten und erneut versuchen.", { status: 429, headers: { "Retry-After": "60" } });
  }

  const { id } = await params;
  const boardId = Number(id);
  const board = await getInventoryBoardById(boardId);
  if (!board || !(await canAccessInventoryBoard(user, board))) {
    return new Response("Forbidden", { status: 403 });
  }

  const visible = await getVisibleInventoryFieldKeys(board.id);
  const isShown = (field: string | null) => field == null || visible.has(field);
  const requested = new URL(request.url).searchParams.get("sort") ?? "name";
  const sort =
    Object.hasOwn(COMPARATORS, requested) && isShown(COMPARATORS[requested].field)
      ? requested
      : "name";
  // Verfügbarkeit ist operativ und wird vor dem Maskieren abgeleitet; danach
  // enthält jede Zeile nur noch Werte aktivierter Felder.
  const items: Row[] = (await listInventoryItems(board.id))
    .map((it) => maskHiddenInventoryFields({ ...it, availabilityText: availabilityText(it) }, visible))
    .sort(COMPARATORS[sort].cmp);

  const columns = COLUMNS.filter((c) => isShown(c.field));
  const header = columns.map((c) => c.header);
  const rows = items.map((it) => columns.map((c) => c.value(it)));

  // BOM + Semikolon → Excel (DE) öffnet Umlaute und Spalten korrekt.
  const csv = buildCsv([header, ...rows]);

  const safeName = board.name.replace(/[^\w.-]+/g, "_").slice(0, 60) || "inventar";
  const filename = `inventar-${safeName}-${sort}.csv`;

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": contentDisposition(filename, "attachment"),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    },
  });
}
