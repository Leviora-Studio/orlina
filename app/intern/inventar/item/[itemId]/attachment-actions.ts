// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { deleteConfirmationError } from "@/lib/confirmation";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { AUSWEIS_MIME, PDF_MIME } from "@/lib/constants";
import { validateUpload } from "@/lib/attachments";
import {
  canEditInventoryBoard,
  getInventoryBoardById,
} from "@/lib/inventory";
import { getInventoryItemById } from "@/lib/inventory-items";
import {
  advanceLoanToContractProvided,
  getLoanById,
} from "@/lib/inventory-loans";
import {
  addInventoryAttachment,
  deleteInventoryAttachment,
  getInventoryAttachmentById,
  INVENTORY_ATTACHMENT_KINDS,
  type InventoryAttachmentKind,
} from "@/lib/inventory-attachments";
import type { InventoryItem } from "@/lib/db/schema";

export type AttachmentState = { error?: string; ok?: boolean };

async function assertItemAccess(
  itemId: number,
): Promise<{ userId: number; item: InventoryItem }> {
  const user = await requireUser();
  const item = await getInventoryItemById(itemId);
  if (!item) throw new Error("Gegenstand nicht gefunden.");
  const board = await getInventoryBoardById(item.boardId);
  if (!board || !(await canEditInventoryBoard(user, board))) {
    throw new Error("Kein Zugriff.");
  }
  return { userId: user.id, item };
}

export async function uploadInventoryAttachmentAction(
  _prev: AttachmentState,
  formData: FormData,
): Promise<AttachmentState> {
  const itemId = Number(formData.get("itemId"));
  const kind = String(formData.get("kind")) as InventoryAttachmentKind;
  if (!INVENTORY_ATTACHMENT_KINDS.includes(kind)) {
    return { error: "Ungültige Dateiart." };
  }

  let access;
  try {
    access = await assertItemAccess(itemId);
  } catch {
    return { error: "Kein Zugriff." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  // Kaufbelege dürfen auch Foto-Scans sein (PDF/PNG/JPG); Verträge/Anträge PDF.
  const allowed = kind === "receipt" ? AUSWEIS_MIME : PDF_MIME;
  const err = validateUpload(file, allowed);
  if (err) return { error: err };

  try {
    await addInventoryAttachment(itemId, kind, file, access.userId);
  } catch {
    return { error: "Upload fehlgeschlagen. Bitte erneut versuchen." };
  }
  revalidatePath(`/intern/inventar/item/${itemId}`);
  return { ok: true };
}

/**
 * Leihvertrag (oder Leihantrag) für einen konkreten Entleihvorgang bereitstellen.
 * Wird über die Statusseite vom Entleiher heruntergeladen + unterschrieben.
 */
export async function uploadLoanContractAction(
  _prev: AttachmentState,
  formData: FormData,
): Promise<AttachmentState> {
  const loan = await getLoanById(Number(formData.get("loanId")));
  if (!loan) return { error: "Vorgang nicht gefunden." };
  const kind = String(formData.get("kind")) as InventoryAttachmentKind;
  if (kind !== "loan_contract" && kind !== "loan_request") {
    return { error: "Ungültige Dateiart." };
  }

  let access;
  try {
    access = await assertItemAccess(loan.itemId);
  } catch {
    return { error: "Kein Zugriff." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  const err = validateUpload(file, PDF_MIME);
  if (err) return { error: err };

  try {
    await addInventoryAttachment(loan.itemId, kind, file, access.userId, loan.id, { loanProvision: kind === "loan_contract" ? "Leihvertrag bereitgestellt" : "Leihantrag bereitgestellt" });
  } catch {
    return { error: "Upload fehlgeschlagen. Bitte erneut versuchen." };
  }
  // Leihvertrag bereitgestellt → Vorgang einen Schritt weiterstellen.
  if (kind === "loan_contract") {
    await advanceLoanToContractProvided(loan.id);
  }
  revalidatePath(`/intern/inventar/item/${loan.itemId}`);
  return { ok: true };
}

export async function deleteInventoryAttachmentAction(formData:FormData):Promise<{error?:string}|void>{
  return deleteInventoryAttachmentConfirmedAction(Number(formData.get("attId")),formData.get("confirmation"));
}
export async function deleteInventoryAttachmentConfirmedAction(attachmentId:number,confirmation?:unknown):Promise<{error?:string}|void>{
  const invalid=deleteConfirmationError(confirmation);if(invalid)return invalid;
  const att=await getInventoryAttachmentById(attachmentId);if(!att)return {error:"Datei nicht gefunden."};
  const {item,userId}=await assertItemAccess(att.itemId);
  if(await deleteInventoryAttachment(att.id,userId)==="changed")return {error:"Die Datei wurde inzwischen geändert. Bitte die Seite neu laden."};
  revalidatePath(`/intern/inventar/item/${item.id}`);
  revalidatePath("/intern/inventar/loan/[loanId]","page");
}
