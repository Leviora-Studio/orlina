// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { inventoryAttachments, inventoryLoans } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { requireUser } from "@/lib/auth";
import { isDbId } from "@/lib/db-id";
import {
  canEditInventoryBoard,
  getInventoryBoardById,
  lockLiveInventoryWriter,
} from "@/lib/inventory";
import { getInventoryItemById } from "@/lib/inventory-items";
import { getLoanById } from "@/lib/inventory-loans";
import { getInventoryAttachmentById } from "@/lib/inventory-attachments";
import { absPath, deleteStoredFile, saveNamedBuffer, withPdfSuffix } from "@/lib/attachments";
import { rateLimit } from "@/lib/rate-limit";
import { applyEditsAndSign, pdfErrorSummary } from "@/lib/pdf-apply";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { inventoryFileFields, logFileEvent, prehashStoredFile, userActor } from "@/lib/file-audit";
import type {
  SavePdfInput,
  SavePdfResult,
} from "@/app/intern/card/[id]/pdf-actions";

const TERMINAL_LOAN_STATUSES = new Set(["rejected", "withdrawn"]);
const TERMINAL_LOAN_MSG =
  "Dateien abgelehnter oder zurückgezogener Vorgänge können nicht mehr bearbeitet werden.";

/**
 * Speichert die im In-App-Viewer vorgenommenen PDF-Änderungen (Freitext +
 * Formularfelder) und optional eine Signatur — für Inventar-Anhänge. „new"
 * legt eine zusätzliche Datei am selben Gegenstand/Vorgang an, „replace"
 * ersetzt in-place. Board-Zugriff erforderlich. Gleiche Signatur wie der
 * Karten-Speicherpfad, damit der PdfEditor beide nutzen kann.
 */
export async function saveInventoryPdfEditsAction(
  input: SavePdfInput,
): Promise<SavePdfResult> {
  const user = await requireUser();
  if (!input || !isDbId(input.attachmentId)) {
    return { ok: false, error: "Ungültige Eingabe." };
  }
  if (!rateLimit(`pdf-save:${user.id}`, 30, 60_000)) {
    return { ok: false, error: "Zu viele Anfragen. Bitte kurz warten." };
  }
  const mode = input.mode === "replace" ? "replace" : "new";

  // Erst Zugriff prüfen, dann Eigenschaften der Datei: Fehlende und fremde
  // Anhänge ergeben dieselbe Meldung (kein Rückschluss auf MIME/Existenz).
  const att = await getInventoryAttachmentById(input.attachmentId);
  const item = att ? await getInventoryItemById(att.itemId) : undefined;
  const board = item ? await getInventoryBoardById(item.boardId) : undefined;
  if (!att || !item || !board || !(await canEditInventoryBoard(user, board))) {
    return { ok: false, error: "Kein Zugriff." };
  }
  // Wie bei Karten: Ausweisdokumente werden weder bearbeitet, signiert noch kopiert.
  if (att.kind === "student_card") {
    return { ok: false, error: "Der Studierendenausweis kann nicht bearbeitet werden." };
  }
  if (att.mime !== "application/pdf") {
    return { ok: false, error: "Nur PDF-Dateien können bearbeitet werden." };
  }
  // Vom Entleiher hochgeladene Verträge (uploadedBy === null) bleiben unverändert
  // erhalten (append-only): In-place-Ersetzen würde die Herkunft überschreiben.
  if (mode === "replace" && att.kind === "loan_contract" && att.uploadedBy === null) {
    return {
      ok: false,
      error: "Vom Entleiher hochgeladene Verträge können nicht überschrieben werden. Bitte als neue Kopie speichern.",
    };
  }
  if (att.loanId != null) {
    const loan = await getLoanById(att.loanId);
    if (!loan || TERMINAL_LOAN_STATUSES.has(loan.status)) {
      return { ok: false, error: TERMINAL_LOAN_MSG };
    }
  }

  let pdf: Buffer;
  try {
    pdf = await readFile(absPath(att.path));
  } catch {
    return { ok: false, error: "Originaldatei nicht lesbar." };
  }

  const result = await applyEditsAndSign(user, input, pdf);
  if (!result.ok) return result;
  const { pdf: outPdf, signed, warning } = result;
  // Wie bei Kartenanhängen: Wiederholtes Bearbeiten/Signieren darf die Datei nicht unbegrenzt wachsen lassen.
  if (outPdf.length > MAX_UPLOAD_BYTES) {
    return { ok: false, error: "Die bearbeitete PDF-Datei ist größer als 25 MB und wurde nicht gespeichert." };
  }
  const noun = signed ? "signiert" : "bearbeitet";
  const subdir = join("inventory", String(item.id));

  if (mode === "replace") {
    const saved = await saveNamedBuffer(
      subdir,
      att.filename,
      outPdf,
      "application/pdf",
    );
    const oldPath = att.path;
    const beforeSha = await prehashStoredFile("inventory_attachments", att.id, oldPath);
    try {
      await db.transaction(async (tx) => {
        if (!(await lockLiveInventoryWriter(tx, user.id, board.id, user.sessionVersion))) throw new Error("no-access");
        if (att.loanId != null) {
          const [lockedLoan] = await tx
            .select({ status: inventoryLoans.status })
            .from(inventoryLoans)
            .where(and(activeRows.inventoryLoans, eq(inventoryLoans.id, att.loanId)))
            .for("share");
          if (!lockedLoan || TERMINAL_LOAN_STATUSES.has(lockedLoan.status)) {
            throw new Error("loan-terminal");
          }
        }
        const [updated] = await tx
          .update(inventoryAttachments)
          .set({
            path: saved.relPath,
            size: saved.size,
            mime: "application/pdf",
            uploadedAt: new Date(),
            uploadedBy: user.id,
          })
          .where(
            and(
              eq(inventoryAttachments.id, att.id),
              eq(inventoryAttachments.path, oldPath),
              att.kind === "loan_contract" ? isNotNull(inventoryAttachments.uploadedBy) : undefined,
            ),
          )
          .returning();
        if (!updated) throw new Error("attachment-changed");
        await logFileEvent(tx, { ...inventoryFileFields(updated), action: signed ? "sign_replace" : "edit_replace", actor: userActor(user.id), sha256: saved.sha256,
          details: { source: "web", before: { kind: att.kind, size: att.size, mime: att.mime, sha256: beforeSha } } });
      });
    } catch (error) {
      await deleteStoredFile(saved.relPath);
      if ((error as Error)?.message === "attachment-changed") return { ok: false, error: "Die PDF-Datei wurde inzwischen geändert oder gelöscht. Bitte neu öffnen." };
      if ((error as Error)?.message === "loan-terminal") return { ok: false, error: TERMINAL_LOAN_MSG };
      if ((error as Error)?.message === "no-access") return { ok: false, error: "Kein Zugriff." };
      console.error("[inventory-pdf-edit] replace failed:", pdfErrorSummary(error));
      return { ok: false, error: "Die PDF-Datei konnte nicht gespeichert werden." };
    }
    await deleteStoredFile(oldPath);
    revalidatePath(`/intern/inventar/item/${item.id}`);
    return { ok: true, attachmentId: att.id, signed, warning };
  }

  const newName = withPdfSuffix(att.filename, noun);
  const saved = await saveNamedBuffer(
    subdir,
    newName,
    outPdf,
    "application/pdf",
  );
  let ins: { id: number };
  try {
    ins = await db.transaction(async (tx) => {
      if (!(await lockLiveInventoryWriter(tx, user.id, board.id, user.sessionVersion))) throw new Error("no-access");
      if (att.loanId != null) {
        const [lockedLoan] = await tx
          .select({ status: inventoryLoans.status })
          .from(inventoryLoans)
          .where(and(activeRows.inventoryLoans, eq(inventoryLoans.id, att.loanId)))
          .for("share");
        if (!lockedLoan || TERMINAL_LOAN_STATUSES.has(lockedLoan.status)) {
          throw new Error("loan-terminal");
        }
      }
      // Die Quelle muss unverändert vorhanden sein (sonst entstünde eine Kopie eines gelöschten/ersetzten Stands).
      const [current] = await tx.select({ id: inventoryAttachments.id }).from(inventoryAttachments)
        .where(and(eq(inventoryAttachments.id, att.id), eq(inventoryAttachments.itemId, item.id), eq(inventoryAttachments.path, att.path))).for("update");
      if (!current) throw new Error("attachment-changed");
      const [row] = await tx
        .insert(inventoryAttachments)
        .values({
          itemId: item.id,
          loanId: att.loanId,
          kind: att.kind,
          filename: newName,
          path: saved.relPath,
          mime: "application/pdf",
          size: saved.size,
          uploadedBy: user.id,
        })
        .returning();
      await logFileEvent(tx, { ...inventoryFileFields(row), action: signed ? "sign_new" : "edit_new", actor: userActor(user.id), sha256: saved.sha256,
        details: { source: "web", sourceFile: { fileId: att.id, filename: att.filename, kind: att.kind } } });
      return row;
    });
  } catch (error) {
    await deleteStoredFile(saved.relPath);
    if ((error as Error)?.message === "attachment-changed") return { ok: false, error: "Die PDF-Datei wurde inzwischen geändert oder gelöscht. Bitte neu öffnen." };
    if ((error as Error)?.message === "loan-terminal") return { ok: false, error: TERMINAL_LOAN_MSG };
    if ((error as Error)?.message === "no-access") return { ok: false, error: "Kein Zugriff." };
    console.error("[inventory-pdf-edit] copy failed:", pdfErrorSummary(error));
    return { ok: false, error: "Die PDF-Datei konnte nicht gespeichert werden." };
  }
  revalidatePath(`/intern/inventar/item/${item.id}`);
  return { ok: true, attachmentId: ins.id, signed, warning };
}
