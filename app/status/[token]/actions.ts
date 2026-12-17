"use server";

import { revalidatePath } from "next/cache";
import { PDF_MIME } from "@/lib/constants";
import { validateUploadContent } from "@/lib/attachments";
import { logActivity } from "@/lib/activity";
import { maybeArchive } from "@/lib/archive";
import { applyStatusTriggerAssignments, applyTriggerAssignments } from "@/lib/trigger-assignments";
import { allowFormRequest, clientKey } from "@/lib/rate-limit";
import { PUBLIC_UPLOAD_BUSY_MESSAGE, publicSingleUploadSlots } from "@/lib/public-upload-limits";
import { resolveApplicationCardId } from "@/lib/public-status";
import { storePublicAttachment, submitPublicWorkflow, PublicWorkflowError } from "@/lib/public-workflow";
import { parseItemIds, ReceiptItemError } from "@/lib/application-portal/receipt-items";

export type PublicUploadState = { error?: string; success?: string };

export async function addPublicFileAction(token: string, _prev: PublicUploadState, formData: FormData): Promise<PublicUploadState> {
  if (!(await allowFormRequest("public-upload"))) return { error: "Zu viele Uploads. Bitte versuche es in einer Minute erneut." };
  const cardId = await resolveApplicationCardId(token);
  if (cardId == null) return { error: "Antrag nicht gefunden." };
  const purpose = formData.get("purpose") ?? "general";
  if (purpose !== "general" && purpose !== "resubmission" && purpose !== "receipt") return { error: "Ungültige Uploadart." };
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Bitte eine PDF-Datei auswählen." };
  const release = publicSingleUploadSlots.tryAcquire(await clientKey("public-upload-slot"));
  if (!release) return { error: PUBLIC_UPLOAD_BUSY_MESSAGE };
  let filename: string;
  try {
    const error = await validateUploadContent(file, PDF_MIME);
    if (error) return { error };
    let itemIds: number[] = [];
    try { itemIds = purpose === "receipt" ? parseItemIds(formData.getAll("itemId")) : []; }
    catch (e) { return { error: e instanceof ReceiptItemError ? e.message : "Ungültige Auswahl." }; }
    try { filename = await storePublicAttachment(cardId, purpose, file, itemIds); }
    catch (e) {
      return { error: e instanceof PublicWorkflowError ? e.message : "Datei konnte nicht zugeordnet werden. Bitte erneut versuchen." };
    }
  } finally {
    release();
  }
  // Committed uploads remain successful even if ancillary activity logging fails.
  try { await logActivity(cardId, null, "attachment_added", `Datei eingereicht (öffentlich, ${purpose}): ${filename}`); } catch { /* upload remains successful */ }
  revalidatePath(`/status/${token}`);
  return { success: `Hinzugefügt: ${filename}` };
}

export async function submitPublicAction(token: string, _prev: PublicUploadState, formData: FormData): Promise<PublicUploadState> {
  if (!(await allowFormRequest("public-submit"))) return { error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut." };
  const cardId = await resolveApplicationCardId(token);
  if (cardId == null) return { error: "Antrag nicht gefunden." };
  const purpose = formData.get("purpose");
  if (purpose !== "receipt" && purpose !== "resubmission") return { error: "Bitte den Einreichungsbereich auswählen." };
  try {
    const result = await submitPublicWorkflow(cardId, purpose);
    await logActivity(cardId, null, "status", purpose === "receipt" ? "Quittung eingereicht (öffentlich)" : "Nachreichung eingereicht (öffentlich)");
    if (result.target != null) {
      await applyStatusTriggerAssignments(cardId, result.target, ["receipt"]);
      await maybeArchive(cardId);
    } else {
      // Ohne Spaltenwechsel (Nachreichung, gesperrte oder auf Sperrung wartende Karte)
      // gilt nur der Trigger der jeweiligen Einreichung.
      await applyTriggerAssignments(cardId, [purpose === "receipt" ? "receipt" : "resubmit"]);
    }
    revalidatePath(`/status/${token}`);
    revalidatePath(`/intern/board/${result.boardId}`);
    return { success: "Eingereicht. Vielen Dank!" };
  } catch (e) {
    return { error: e instanceof PublicWorkflowError ? e.message : "Einreichen konnte nicht abgeschlossen werden. Bitte den Status prüfen." };
  }
}
