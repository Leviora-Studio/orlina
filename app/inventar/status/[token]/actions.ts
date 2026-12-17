// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull, sql } from "drizzle-orm";
import { inventoryAttachments } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { allowFormRequest, clientKey } from "@/lib/rate-limit";
import { PUBLIC_UPLOAD_BUSY_MESSAGE, publicSingleUploadSlots } from "@/lib/public-upload-limits";
import { AUSWEIS_MIME } from "@/lib/constants";
import { validateUploadContent } from "@/lib/attachments";
import {
  getLoanByToken,
  lockLoanForPublicContractTx,
  submitLoanContract,
  withdrawLoan,
} from "@/lib/inventory-loans";
import {
  addInventoryAttachment,
  listLoanAttachments,
} from "@/lib/inventory-attachments";

export type PublicContractState = { error?: string; ok?: boolean };

const MAX_SIGNED_UPLOADS = 5;
class PublicUploadRejected extends Error {}

/**
 * Entleiher lädt den unterschriebenen Leihvertrag (Scan/Foto) hoch. Append-only,
 * landet intern am Vorgang (loanId), uploadedBy NULL (= vom Entleiher).
 */
export async function uploadSignedContractAction(
  token: string,
  _prev: PublicContractState,
  formData: FormData,
): Promise<PublicContractState> {
  if (!(await allowFormRequest("inventory-contract"))) {
    return {
      error: "Zu viele Uploads. Bitte versuche es in einer Minute erneut.",
    };
  }
  const loan = await getLoanByToken(token);
  if (!loan) return { error: "Vorgang nicht gefunden." };
  // Dasselbe Statustor wie beim Einsenden: Ohne diese Prüfung konnte der
  // Entleiher noch Dateien an einen längst abgelehnten, zurückgezogenen,
  // laufenden oder zurückgegebenen Vorgang hängen — die Statusseite bleibt über
  // den Token ja dauerhaft erreichbar. Die Uploads landen unlöschbar
  // (append-only) am Gegenstand und wären für das Gremium nicht mehr
  // zuzuordnen.
  if (loan.status !== "requested" && loan.status !== "contract_provided") {
    return { error: "Für diesen Vorgang sind keine Uploads mehr möglich." };
  }

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Keine Datei ausgewählt." };
  const release = publicSingleUploadSlots.tryAcquire(await clientKey("inventory-contract-slot"));
  if (!release) return { error: PUBLIC_UPLOAD_BUSY_MESSAGE };
  try {
    // Unterschriebener Vertrag als PDF oder Scan/Foto (PNG/JPG).
    const err = await validateUploadContent(file, AUSWEIS_MIME);
    if (err) return { error: err };

    const existing = await listLoanAttachments(loan.id);
    const signed = existing.filter(
      (a) => a.kind === "loan_contract" && a.uploadedBy === null,
    );
    if (signed.length >= MAX_SIGNED_UPLOADS) {
      return { error: "Maximale Anzahl erreicht." };
    }

    // Status, Tracking-Karte und Höchstzahl erneut unter denselben Sperren wie withdrawLoan/syncLoanFromCard prüfen.
    await addInventoryAttachment(loan.itemId, "loan_contract", file, null, loan.id, { publicContract: "Unterschriebener Leihvertrag über den Status-Link" }, async (tx) => {
      const locked = await lockLoanForPublicContractTx(tx, loan.id);
      if (!locked) throw new PublicUploadRejected("Für diesen Vorgang sind keine Uploads mehr möglich.");
      if (locked.itemId !== loan.itemId) throw new PublicUploadRejected("Der Vorgang wurde geändert. Bitte die Seite neu laden und erneut versuchen.");
      const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(inventoryAttachments)
        .where(and(activeRows.inventoryAttachments, eq(inventoryAttachments.loanId, loan.id), eq(inventoryAttachments.kind, "loan_contract"), isNull(inventoryAttachments.uploadedBy)));
      if ((count?.value ?? 0) >= MAX_SIGNED_UPLOADS) throw new PublicUploadRejected("Maximale Anzahl erreicht.");
    });
  } catch (error) {
    if (error instanceof PublicUploadRejected) return { error: error.message };
    throw error;
  } finally {
    release();
  }
  // Nur anhängen — den Status stellt der Entleiher bewusst per „Vertrag
  // einsenden" weiter (submitContractAction), nicht schon beim Hochladen.
  revalidatePath(`/inventar/status/${token}`);
  return { ok: true };
}

/**
 * Entleiher bestätigt „Vertrag einsenden": alle Unterlagen sind angefügt →
 * Vorgang auf „Vertrag unterschrieben" stellen (und die Tracking-Karte in die
 * passende Spalte bewegen). Verlangt mind. ein hochgeladenes Dokument.
 */
export async function submitContractAction(
  token: string,
  _prev: PublicContractState,
  _formData: FormData,
): Promise<PublicContractState> {
  if (!(await allowFormRequest("inventory-contract"))) {
    return {
      error: "Zu viele Anfragen. Bitte versuche es in einer Minute erneut.",
    };
  }
  const loan = await getLoanByToken(token);
  if (!loan) return { error: "Vorgang nicht gefunden." };
  if (loan.status !== "requested" && loan.status !== "contract_provided") {
    return { error: "Der Vertrag wurde bereits eingesendet." };
  }
  const existing = await listLoanAttachments(loan.id);
  const uploaded = existing.filter(
    (a) => a.kind === "loan_contract" && a.uploadedBy === null,
  );
  if (uploaded.length === 0) {
    return { error: "Bitte lade zuerst deine unterschriebenen Dokumente hoch." };
  }
  const submitted = await submitLoanContract(loan.id);
  revalidatePath(`/inventar/status/${token}`);
  if (!submitted) return { error: "Der Vertrag konnte nicht eingesendet werden. Bitte lade die Seite neu." };
  return { ok: true };
}

/**
 * Einreicher zieht seine Anfrage zurück (nur solange noch nicht angenommen).
 *
 * Ratenbegrenzt wie die übrigen öffentlichen Aktionen: Die Aktion schlägt bei
 * jedem Aufruf eine Datenbanktransaktion an und war als einzige des öffentlichen
 * Leih-Ablaufs ungebremst. Sie liefert nichts an die Oberfläche zurück, deshalb
 * gibt es hier keine Meldung — die Seite lädt einfach unverändert neu.
 */
export async function withdrawRequestAction(token: string): Promise<void> {
  if (!(await allowFormRequest("inventory-request"))) return;
  const loan = await getLoanByToken(token);
  if (!loan) return;
  await withdrawLoan(loan.id);
  revalidatePath(`/inventar/status/${token}`);
}
