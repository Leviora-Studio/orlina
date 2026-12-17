// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { deleteConfirmationError } from "@/lib/confirmation";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { activeRows } from "@/lib/trash-visibility";
import {
  canEditInventoryBoard,
  getInventoryBoardById,
  InventoryForbiddenError,
  lockLiveInventoryWriter,
} from "@/lib/inventory";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import {
  addInventoryOption,
  createInventoryItem,
  deleteInventoryItem,
  getInventoryItemById,
  InventoryItemInputError,
  updateInventoryItem,
  type ItemInput,
  type ItemPatch,
  type OptionKind,
} from "@/lib/inventory-items";
import { addInventoryAttachment } from "@/lib/inventory-attachments";
import { AUSWEIS_MIME } from "@/lib/constants";
import { validateUploadContent } from "@/lib/attachments";
import { parseEuroToCents as parseEuro } from "@/lib/money";
import { isDbId } from "@/lib/db-id";
import { inventoryItems, type User } from "@/lib/db/schema";

export type ItemActionState = { error?: string; ok?: boolean };

/** Euro-String („12,50" / „12.5" / „12.50" / „1.234,56") → Cent, oder null. */
function parseEuroToCents(raw: FormDataEntryValue | null): number | null {
  return typeof raw === "string" ? parseEuro(raw) : null;
}

function parseDate(raw: FormDataEntryValue | null): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function parseOptionId(raw: FormDataEntryValue | null): number | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const n = Number(raw.trim());
  return isDbId(n) ? n : null;
}

function parseText(raw: FormDataEntryValue | null): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return s ? s.slice(0, 2000) : null;
}

/** Stückzahl (ganze Zahl ≥ 1), Fallback 1; gedeckelt gegen Unsinn. */
function parseQuantity(raw: FormDataEntryValue | null): number {
  if (typeof raw !== "string") return 1;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, 1_000_000) : 1;
}

function parseCategoryIds(formData: FormData): number[] {
  return formData
    .getAll("categoryIds")
    .map((v) => (typeof v === "string" ? Number(v.trim()) : NaN))
    .filter(isDbId);
}

/** Aus dem Formular nur die am Board sichtbaren Felder übernehmen. */
function readFields(formData: FormData, visible: Set<string>) {
  const out: ItemPatch = {};
  // Stückzahl ist immer verfügbar (nicht feld-gated), Standard 1.
  out.quantity = parseQuantity(formData.get("quantity"));
  if (visible.has("group"))
    out.groupName = parseText(formData.get("groupName"));
  if (visible.has("number")) out.number = parseText(formData.get("number"));
  if (visible.has("serial_number"))
    out.serialNumber = parseText(formData.get("serialNumber"));
  if (visible.has("condition")) {
    const cond = String(formData.get("condition") ?? "active");
    out.condition = ["active", "defect", "lost"].includes(cond)
      ? cond
      : "active";
    out.conditionNote = parseText(formData.get("conditionNote"));
  }
  if (visible.has("lendable")) out.lendable = formData.get("lendable") === "1";
  if (visible.has("location"))
    out.locationId = parseOptionId(formData.get("locationId"));
  if (visible.has("price")) out.price = parseEuroToCents(formData.get("price"));
  if (visible.has("purchase_date"))
    out.purchaseDate = parseDate(formData.get("purchaseDate"));
  if (visible.has("vendor")) out.vendor = parseText(formData.get("vendor"));
  if (visible.has("notes")) out.notes = parseText(formData.get("notes"));
  if (visible.has("category")) out.categoryIds = parseCategoryIds(formData);
  return out;
}

const NO_ACCESS = { error: "Kein Zugriff." } as const;

/** Board mit Schreibrecht oder null. Anmeldung (`requireUser`, leitet um) wird
 * VOR jeder Abfrage geprüft und nie abgefangen; fehlende und fremde Objekte
 * ergeben dieselbe Meldung. */
async function editableBoard(user: User, boardId: number) {
  const board = await getInventoryBoardById(boardId);
  return board && (await canEditInventoryBoard(user, board)) ? board : null;
}

export async function createInventoryItemAction(
  _prev: ItemActionState,
  formData: FormData,
): Promise<ItemActionState> {
  const user = await requireUser();
  const boardId = Number(formData.get("boardId"));
  if (!(await editableBoard(user, boardId))) return NO_ACCESS;

  const name = parseText(formData.get("name"));
  if (!name) return { error: "Bezeichnung erforderlich." };

  const visible = await getVisibleInventoryFieldKeys(boardId);
  const fields = readFields(formData, visible);
  const data: ItemInput = {
    name,
    groupName: fields.groupName ?? null,
    quantity: fields.quantity ?? 1,
    number: fields.number ?? null,
    serialNumber: fields.serialNumber ?? null,
    condition: fields.condition ?? "active",
    conditionNote: fields.conditionNote ?? null,
    lendable: fields.lendable ?? true,
    locationId: fields.locationId ?? null,
    price: fields.price ?? null,
    purchaseDate: fields.purchaseDate ?? null,
    vendor: fields.vendor ?? null,
    notes: fields.notes ?? null,
    categoryIds: fields.categoryIds ?? [],
  };
  let itemId: number;
  try {
    itemId = await createInventoryItem(boardId, user.id, data);
  } catch (e) {
    if (e instanceof InventoryItemInputError) return { error: e.message };
    throw e;
  }

  // Kaufbelege, die direkt beim Anlegen hochgeladen wurden (optional, max. 10).
  const receipts = formData
    .getAll("receiptFiles")
    .filter((f): f is File => f instanceof File && f.size > 0)
    .slice(0, 10);
  for (const file of receipts) {
    if (await validateUploadContent(file, AUSWEIS_MIME)) continue; // ungültige überspringen
    try {
      await addInventoryAttachment(itemId, "receipt", file, user.id, null, {}, async (tx) => {
        const [current] = await tx
          .select({ boardId: inventoryItems.boardId })
          .from(inventoryItems)
          .where(and(activeRows.inventoryItems, eq(inventoryItems.id, itemId)))
          .for("share");
        if (!current || current.boardId !== boardId || !(await lockLiveInventoryWriter(tx, user.id, boardId, user.sessionVersion))) {
          throw new Error("no-access");
        }
      });
    } catch {
      /* einzelnen fehlgeschlagenen Beleg ignorieren */
    }
  }

  revalidatePath(`/intern/inventar/${boardId}`);
  return { ok: true };
}

export async function updateInventoryItemAction(
  _prev: ItemActionState,
  formData: FormData,
): Promise<ItemActionState> {
  const user = await requireUser();
  const itemId = Number(formData.get("itemId"));
  const item = await getInventoryItemById(itemId);
  if (!item || !(await editableBoard(user, item.boardId))) return NO_ACCESS;

  const name = parseText(formData.get("name"));
  if (!name) return { error: "Bezeichnung erforderlich." };

  const visible = await getVisibleInventoryFieldKeys(item.boardId);
  const patch = readFields(formData, visible);
  patch.name = name;
  try {
    await updateInventoryItem(itemId, patch);
  } catch (e) {
    if (e instanceof InventoryItemInputError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/intern/inventar/${item.boardId}`);
  return { ok: true };
}

export async function deleteInventoryItemAction(
  _prev: ItemActionState,
  formData: FormData,
): Promise<ItemActionState> {
  const user = await requireUser();
  const invalid=deleteConfirmationError(formData.get("confirmation"));if(invalid)return invalid;
  const itemId = Number(formData.get("itemId"));
  const item = await getInventoryItemById(itemId);
  if (!item || !(await editableBoard(user, item.boardId))) return NO_ACCESS;
  try {
    await deleteInventoryItem(itemId, user.id, user.sessionVersion);
  } catch (e) {
    if (e instanceof InventoryForbiddenError) return NO_ACCESS;
    throw e;
  }
  revalidatePath(`/intern/inventar/${item.boardId}`);
  return { ok: true };
}

const optionSchema = z.object({
  boardId: z.coerce.number().int().positive().refine(isDbId, "Ungültiges Inventar."),
  kind: z.enum(["category", "location"]),
  name: z.string().trim().min(1, "Name erforderlich.").max(80),
});

/**
 * Neue Option (Kategorie/Standort) direkt beim Erfassen anlegen.
 * Gibt die Option zurück, damit der Client sie sofort auswählen kann.
 */
export async function addInventoryOptionAction(input: {
  boardId: number;
  kind: OptionKind;
  name: string;
}): Promise<{ id: number; name: string; kind: OptionKind } | { error: string }> {
  const user = await requireUser();
  const parsed = optionSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültige Eingabe." };
  }
  if (!(await editableBoard(user, parsed.data.boardId))) return NO_ACCESS;
  // Ausgeblendete Feldkataloge weder ergänzen noch über vorhandene IDs abtasten.
  const visible = await getVisibleInventoryFieldKeys(parsed.data.boardId);
  if (!visible.has(parsed.data.kind)) {
    return { error: "Dieses Feld ist im Inventar nicht aktiviert." };
  }
  const opt = await addInventoryOption(
    parsed.data.boardId,
    parsed.data.kind,
    parsed.data.name,
  );
  revalidatePath(`/intern/inventar/${parsed.data.boardId}`);
  return { id: opt.id, name: opt.name, kind: opt.kind as OptionKind };
}
