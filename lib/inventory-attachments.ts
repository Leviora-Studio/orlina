// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { isDbId } from "@/lib/db-id";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { join } from "node:path";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  inventoryAttachments,
  inventoryItems,
  type InventoryAttachment,
} from "@/lib/db/schema";
import { lockLiveInventoryWriter } from "@/lib/inventory";
import { deleteStoredFile, saveNamedFile } from "@/lib/attachments";
import { inventoryFileFields, logFileEvent, prehashStoredFile, PUBLIC_ACTOR, userActor } from "@/lib/file-audit";
import {
  INVENTORY_ATTACHMENT_KINDS,
  INVENTORY_ATTACHMENT_LABELS,
  type InventoryAttachmentKind,
} from "@/lib/inventory-attachment-kinds";

// Für bestehende Server-Importe aus diesem Modul weiterreichen.
export {
  INVENTORY_ATTACHMENT_KINDS,
  INVENTORY_ATTACHMENT_LABELS,
  type InventoryAttachmentKind,
};

/** Alle Dateien eines Gegenstands, nach Art gruppiert (neueste zuerst). */
export async function listInventoryAttachments(
  itemId: number,
): Promise<Record<InventoryAttachmentKind, InventoryAttachment[]>> {
  const rows = await db
    .select()
    .from(inventoryAttachments)
    .where(trashAnd(activeRows.inventoryAttachments, eq(inventoryAttachments.itemId, itemId)))
    .orderBy(desc(inventoryAttachments.uploadedAt));
  const grouped: Record<InventoryAttachmentKind, InventoryAttachment[]> = {
    receipt: [],
    loan_request: [],
    loan_contract: [],
    student_card: [],
    other: [],
  };
  for (const r of rows) {
    const k = r.kind as InventoryAttachmentKind;
    if (grouped[k]) grouped[k].push(r);
  }
  return grouped;
}

/** Dateien, die an einen konkreten Entleihvorgang/Anfrage gebunden sind. */
export async function listLoanAttachments(
  loanId: number,
): Promise<InventoryAttachment[]> {
  if (!isDbId(loanId)) return [];
  return db
    .select()
    .from(inventoryAttachments)
    .where(trashAnd(activeRows.inventoryAttachments, eq(inventoryAttachments.loanId, loanId)))
    .orderBy(desc(inventoryAttachments.uploadedAt));
}

export async function getInventoryAttachmentById(
  id: number,
): Promise<InventoryAttachment | undefined> {
  if (!isDbId(id)) return undefined;
  const [row] = await db
    .select()
    .from(inventoryAttachments)
    .where(trashAnd(activeRows.inventoryAttachments, eq(inventoryAttachments.id, id)))
    .limit(1);
  return row;
}

/**
 * Datei speichern + Anhang-Zeile anlegen. Gibt die Anhang-ID zurück.
 * Ohne `uploadedBy` stammt die Datei aus dem öffentlichen Status-Link
 * (Protokoll: „Antragsteller (öffentlich)"). Anhang und Dateiprotokoll werden
 * gemeinsam gespeichert.
 */
export async function addInventoryAttachment(
  itemId: number,
  kind: InventoryAttachmentKind,
  file: File,
  uploadedBy: number | null,
  loanId: number | null = null,
  details: Record<string, unknown> = {},
  /** Prüfung unter Sperre in derselben Transaktion (z. B. Status und Höchstzahl öffentlicher Uploads). */
  guard?: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>,
): Promise<number> {
  const saved = await saveNamedFile(join("inventory", String(itemId)), file);
  try {
    return await db.transaction(async (tx) => {
      if (guard) await guard(tx);
      const [row] = await tx
        .insert(inventoryAttachments)
        .values({
          itemId,
          loanId,
          kind,
          filename: saved.filename,
          path: saved.relPath,
          mime: saved.mime,
          size: saved.size,
          uploadedBy,
        })
        .returning();
      await logFileEvent(tx, { ...inventoryFileFields(row), action: "upload", actor: uploadedBy == null ? PUBLIC_ACTOR : userActor(uploadedBy), sha256: saved.sha256,
        details: { source: uploadedBy == null ? "public" : "web", ...details } });
      return row.id;
    });
  } catch (e) {
    // DB-Insert gescheitert → frisch geschriebene Datei wieder entfernen.
    await deleteStoredFile(saved.relPath);
    throw e;
  }
}

/**
 * Sofortiges Löschen (kein Papierkorb) — mit unveränderlichem Protokolleintrag.
 * „changed": Die Datei wurde zwischenzeitlich ersetzt (z. B. PDF-Bearbeitung);
 * es wird nichts gelöscht.
 */
export async function deleteInventoryAttachment(
  id: number,
  actorUserId: number,
  sessionVersion?: number,
): Promise<"deleted" | "missing" | "changed" | "forbidden"> {
  const [row] = await db
    .select()
    .from(inventoryAttachments)
    .where(trashAnd(activeRows.inventoryAttachments, eq(inventoryAttachments.id, id)))
    .limit(1);
  if (!row) return "missing";
  // Studierendenausweise gehören verbindlich zum Leihvorgang und werden nur mit Vorgang/Gegenstand gelöscht.
  if (row.kind === "student_card") return "forbidden";
  // Prüfsumme vor dem Löschen und außerhalb der Transaktion ermitteln. Gelöscht
  // wird nur, wenn der Speicherpfad noch derselbe ist (sonst passten Prüfsumme
  // und entfernte Datei nicht zusammen).
  const sha256 = await prehashStoredFile("inventory_attachments", row.id, row.path);
  const result = await db.transaction(async (tx) => {
    const [item] = await tx
      .select({ boardId: inventoryItems.boardId })
      .from(inventoryItems)
      .where(trashAnd(activeRows.inventoryItems, eq(inventoryItems.id, row.itemId)))
      .for("share");
    if (!item || !(await lockLiveInventoryWriter(tx, actorUserId, item.boardId, sessionVersion))) return "forbidden" as const;
    const [gone] = await tx
      .delete(inventoryAttachments)
      .where(and(eq(inventoryAttachments.id, id), eq(inventoryAttachments.path, row.path)))
      .returning();
    if (!gone) {
      const [still] = await tx.select({ id: inventoryAttachments.id }).from(inventoryAttachments).where(eq(inventoryAttachments.id, id));
      return still ? "changed" as const : "missing" as const;
    }
    await logFileEvent(tx, { ...inventoryFileFields(gone), action: "delete", actor: userActor(actorUserId), sha256, details: { source: "web", finallyDeleted: true } });
    return "deleted" as const;
  });
  if (result === "deleted") await deleteStoredFile(row.path);
  return result;
}

/** Anhänge eines Gegenstands einer bestimmten Art (für die öffentliche/interne Anzeige). */
export async function countInventoryAttachments(
  itemId: number,
  kind: InventoryAttachmentKind,
): Promise<number> {
  const rows = await db
    .select({ id: inventoryAttachments.id })
    .from(inventoryAttachments)
    .where(
      trashAnd(activeRows.inventoryAttachments, and(
        eq(inventoryAttachments.itemId, itemId),
        eq(inventoryAttachments.kind, kind),
      )),
    );
  return rows.length;
}
