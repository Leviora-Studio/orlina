// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { deleteConfirmationError } from "@/lib/confirmation";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { AUSWEIS_MIME, PDF_MIME } from "@/lib/constants";
import { validateUploadContent } from "@/lib/attachments";
import { isDbId } from "@/lib/db-id";
import { activeRows } from "@/lib/trash-visibility";
import { INTERNAL_INVENTORY_UPLOAD_KINDS } from "@/lib/inventory-attachment-kinds";
import {
  canEditInventoryBoard,
  getInventoryBoardById,
  lockLiveInventoryWriter,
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
  type InventoryAttachmentKind,
} from "@/lib/inventory-attachments";
import { inventoryItems, inventoryLoans, type InventoryItem, type User } from "@/lib/db/schema";

export type AttachmentState = { error?: string; ok?: boolean };

const NO_ACCESS = { error: "Kein Zugriff." } as const;
const TERMINAL_LOAN_STATUSES = new Set(["rejected", "withdrawn"]);
class UploadRejectedError extends Error {}

/** Gegenstand mit Schreibrecht oder null. Die Anmeldung wird vor jeder Abfrage
 * geprüft (`requireUser` leitet um und wird nie abgefangen); fehlende und
 * fremde Objekte ergeben dieselbe Meldung. */
async function editableItem(user: User, itemId: number): Promise<InventoryItem | null> {
  const item = await getInventoryItemById(itemId);
  if (!item) return null;
  const board = await getInventoryBoardById(item.boardId);
  return board && (await canEditInventoryBoard(user, board)) ? item : null;
}

export async function uploadInventoryAttachmentAction(
  _prev: AttachmentState,
  formData: FormData,
): Promise<AttachmentState> {
  const user = await requireUser();
  const itemId = Number(formData.get("itemId"));
  const kind = String(formData.get("kind")) as InventoryAttachmentKind;
  if (!INTERNAL_INVENTORY_UPLOAD_KINDS.includes(kind)) {
    return { error: "Ungültige Dateiart." };
  }
  if (!isDbId(itemId) || !(await editableItem(user, itemId))) return NO_ACCESS;

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  // Kaufbelege dürfen auch Foto-Scans sein (PDF/PNG/JPG); Verträge/Anträge PDF.
  const allowed = kind === "receipt" ? AUSWEIS_MIME : PDF_MIME;
  const err = await validateUploadContent(file, allowed);
  if (err) return { error: err };

  try {
    await addInventoryAttachment(itemId, kind, file, user.id, null, {}, async (tx) => {
      const [current] = await tx
        .select({ boardId: inventoryItems.boardId })
        .from(inventoryItems)
        .where(and(activeRows.inventoryItems, eq(inventoryItems.id, itemId)))
        .for("share");
      if (!current || !(await lockLiveInventoryWriter(tx, user.id, current.boardId, user.sessionVersion))) {
        throw new UploadRejectedError(NO_ACCESS.error);
      }
    });
  } catch (error) {
    if (error instanceof UploadRejectedError) return { error: error.message };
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
  const user = await requireUser();
  const kind = String(formData.get("kind")) as InventoryAttachmentKind;
  if (kind !== "loan_contract" && kind !== "loan_request") {
    return { error: "Ungültige Dateiart." };
  }
  const loan = await getLoanById(Number(formData.get("loanId")));
  if (!loan || !(await editableItem(user, loan.itemId))) return NO_ACCESS;
  if (TERMINAL_LOAN_STATUSES.has(loan.status)) {
    return { error: "Für abgelehnte oder zurückgezogene Vorgänge können keine Vertragsdateien mehr hochgeladen werden." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  const err = await validateUploadContent(file, PDF_MIME);
  if (err) return { error: err };

  try {
    await addInventoryAttachment(
      loan.itemId,
      kind,
      file,
      user.id,
      loan.id,
      { loanProvision: kind === "loan_contract" ? "Leihvertrag bereitgestellt" : "Leihantrag bereitgestellt" },
      async (tx) => {
        const [currentItem] = await tx
          .select({ boardId: inventoryItems.boardId })
          .from(inventoryItems)
          .where(and(activeRows.inventoryItems, eq(inventoryItems.id, loan.itemId)))
          .for("share");
        if (!currentItem || !(await lockLiveInventoryWriter(tx, user.id, currentItem.boardId, user.sessionVersion))) {
          throw new UploadRejectedError(NO_ACCESS.error);
        }
        const [lockedLoan] = await tx
          .select({ itemId: inventoryLoans.itemId, status: inventoryLoans.status })
          .from(inventoryLoans)
          .where(and(activeRows.inventoryLoans, eq(inventoryLoans.id, loan.id)))
          .for("update");
        if (!lockedLoan || lockedLoan.itemId !== loan.itemId) {
          throw new UploadRejectedError(NO_ACCESS.error);
        }
        if (TERMINAL_LOAN_STATUSES.has(lockedLoan.status)) {
          throw new UploadRejectedError("Für abgelehnte oder zurückgezogene Vorgänge können keine Vertragsdateien mehr hochgeladen werden.");
        }
        if (kind === "loan_contract") {
          await advanceLoanToContractProvided(loan.id, tx);
        }
      },
    );
  } catch (error) {
    if (error instanceof UploadRejectedError) return { error: error.message };
    return { error: "Upload fehlgeschlagen. Bitte erneut versuchen." };
  }
  revalidatePath(`/intern/inventar/item/${loan.itemId}`);
  return { ok: true };
}

export async function deleteInventoryAttachmentAction(formData:FormData):Promise<{error?:string}|void>{
  return deleteInventoryAttachmentConfirmedAction(Number(formData.get("attId")),formData.get("confirmation"));
}
export async function deleteInventoryAttachmentConfirmedAction(attachmentId:number,confirmation?:unknown):Promise<{error?:string}|void>{
  const user=await requireUser();
  const invalid=deleteConfirmationError(confirmation);if(invalid)return invalid;
  const att=await getInventoryAttachmentById(attachmentId);
  const item=att?await editableItem(user,att.itemId):null;
  if(!att||!item)throw new Error(NO_ACCESS.error);
  if(att.kind==="student_card")return {error:"Der Studierendenausweis eines Leihvorgangs kann nicht einzeln gelöscht werden."};
  const outcome=await deleteInventoryAttachment(att.id,user.id,user.sessionVersion);
  if(outcome==="forbidden")throw new Error(NO_ACCESS.error);
  if(outcome==="changed")return {error:"Die Datei wurde inzwischen geändert. Bitte die Seite neu laden."};
  revalidatePath(`/intern/inventar/item/${item.id}`);
  revalidatePath("/intern/inventar/loan/[loanId]","page");
}
