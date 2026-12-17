// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { isPortalApplicationPdf, recordDecisionHash } from "@/lib/application-portal/review";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, cardActivity, cards } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditBoard, getBoardById, lockLiveBoardWriter } from "@/lib/authz";
import {
  absPath,
  deleteStoredFile,
  saveAntragBuffer,
} from "@/lib/attachments";
import { allowRequest } from "@/lib/rate-limit";
import { applyEditsAndSign, pdfErrorSummary, type EditSignInput } from "@/lib/pdf-apply";
import { MAX_UPLOAD_BYTES, PUBLIC_ATTACHMENT_KINDS } from "@/lib/constants";
import { cardFileFields, logFileEvent, prehashStoredFile, userActor } from "@/lib/file-audit";
import { describeCardFile, formatFileSize } from "@/lib/file-audit-display";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";

export type SavePdfInput = {
  attachmentId: number;
  mode: "new" | "replace";
  /** Optionaler Versionsanker für Quellen, die kein normaler Anhang sind. */
  sourceVersion?: string;
} & EditSignInput;

export type SavePdfResult =
  | { ok: true; attachmentId: number; signed: boolean; warning?: string }
  | { ok: false; error: string };

/** Abbruch unter der Kartensperre mit einer Meldung für die Oberfläche. */
class PdfSaveRejected extends Error {}
const PDF_CHANGED = "Die PDF-Datei wurde inzwischen geändert oder gelöscht. Bitte neu öffnen.";

/** Fügt vor der .pdf-Endung ein Suffix ein (z. B. „antrag_signiert.pdf"). */
function withSuffix(filename: string, suffix: string): string {
  const dot = filename.toLowerCase().lastIndexOf(".pdf");
  const base = dot > 0 ? filename.slice(0, dot) : filename;
  return `${base}_${suffix}.pdf`.slice(0, 180);
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Unter der Kartensperre erneut prüfen: Während der langsamen Bearbeitung/Signatur kann die
 * Karte auf ein anderes Board übertragen oder dauerhaft gesperrt, das Schreibrecht entzogen
 * (auch Deaktivierung/Herabstufung) oder ein Dateifeld ausgeblendet worden sein. Eine
 * Quittungskopie dürfte der Datenbank-Trigger sonst noch an eine gesperrte Karte hängen.
 */
async function lockPdfSource(tx: Tx, userId: number, boardId: number, cardId: number, att: typeof attachments.$inferSelect, mode: SavePdfInput["mode"]) {
  const [lockedCard] = await tx.select({ boardId: cards.boardId, lockedAt: cards.lockedAt }).from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
  if (!lockedCard) throw new PdfSaveRejected(PDF_CHANGED);
  if (!(await lockLiveBoardWriter(tx, userId, lockedCard.boardId, boardId))) throw new PdfSaveRejected("Kein Schreibzugriff mehr auf diese Karte. Bitte neu laden.");
  if (lockedCard.lockedAt) throw new PdfSaveRejected("Diese Karte ist dauerhaft gesperrt.");
  const [current] = await tx.select().from(attachments)
    .where(trashAnd(activeRows.attachments, and(eq(attachments.id, att.id), eq(attachments.cardId, cardId)))).for("update");
  if (!current || current.kind !== att.kind) throw new PdfSaveRejected(PDF_CHANGED);
  const visible = await getVisibleFieldKeys(boardId, tx);
  if (!isCardAttachmentVisible(current, visible)) throw new PdfSaveRejected("Anhang nicht gefunden.");
  if (mode === "new" && !visible.has("other_pdfs")) throw new PdfSaveRejected("Das Feld für weitere PDF-Dateien ist auf dem Board nicht aktiviert.");
  return current;
}

/**
 * Speichert die im Viewer vorgenommenen PDF-Änderungen (Freitext + Formular-
 * felder) und optional eine kryptografische Signatur mit dem Zertifikat des
 * Nutzers. „new" legt eine zusätzliche Datei an (Original bleibt erhalten),
 * „replace" ersetzt den Anhang in-place. Board-Zugriff erforderlich.
 */
export async function savePdfEditsAction(
  input: SavePdfInput,
): Promise<SavePdfResult> {
  const user = await requireUser();
  if (
    !input ||
    !Number.isSafeInteger(input.attachmentId) ||
    input.attachmentId < 1 ||
    input.attachmentId > 2_147_483_647 ||
    (input.mode !== "new" && input.mode !== "replace")
  ) {
    return { ok: false, error: "Ungültige Eingabe." };
  }
  if (!(await allowRequest(`pdf-save:${user.id}`, 30, 60_000))) {
    return { ok: false, error: "Zu viele Anfragen. Bitte kurz warten." };
  }
  const mode = input.mode;

  // Erst Existenz und Schreibrecht (einheitliche Meldung), dann Dateityp, Sperre
  // und Feld: Sonst verrieten die Meldungen Eigenschaften fremder Anhänge.
  const notFound = { ok: false as const, error: "Anhang nicht gefunden." };
  const [att] = await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, eq(attachments.id, input.attachmentId)))
    .limit(1);
  if (!att) return notFound;
  const [card] = await db
    .select()
    .from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, att.cardId)))
    .limit(1);
  const board = card ? await getBoardById(card.boardId) : null;
  // Leih-Systemboards: Tracking-Karten werden ausschließlich über das Inventar verwaltet.
  if (!card || !board || board.inventoryBoardId != null || !(await canEditBoard(user, board))) return notFound;
  const visible = await getVisibleFieldKeys(board.id);
  if (!isCardAttachmentVisible(att, visible)) return notFound;
  if (att.mime !== "application/pdf") {
    return { ok: false, error: "Nur PDF-Dateien können bearbeitet werden." };
  }
  if (card.lockedAt) return { ok: false, error: "Diese Karte ist dauerhaft gesperrt." };
  // Der Studierendenausweis bleibt intern: Eine bearbeitete Kopie landete sonst als
  // „weitere Datei" im öffentlich abrufbaren Bereich.
  if (att.kind === "student_card") return { ok: false, error: "Der Studierendenausweis kann nicht bearbeitet werden." };
  // Antragsportal: das eingereichte Antrags-PDF ist unveränderlich, der
  // Antragsbescheid kann ausschließlich signiert werden (docs/ANTRAGSPORTAL_PLAN.md).
  if (await isPortalApplicationPdf(att.id)) return { ok: false, error: "Das eingereichte Antrags-PDF ist gesiegelt und kann nicht bearbeitet werden." };
  if (att.kind === "decision") {
    if (mode !== "replace" || !input.signature || input.edits?.texts?.length || input.edits?.fields?.length)
      return { ok: false, error: "Der Antragsbescheid kann nur signiert, nicht bearbeitet werden." };
  }
  // Kopien werden zu „weiteren Dateien" (über den Status-Link öffentlich): nie aus internen Bereichen.
  if (mode === "new" && !(PUBLIC_ATTACHMENT_KINDS as readonly string[]).includes(att.kind)) {
    return { ok: false, error: "Aus diesem Dateibereich kann keine Kopie erstellt werden." };
  }
  if (mode === "new" && !visible.has("other_pdfs")) {
    return {
      ok: false,
      error: "Das Feld für weitere PDF-Dateien ist auf dem Board nicht aktiviert.",
    };
  }

  let pdf: Buffer;
  try {
    pdf = await readFile(absPath(att.path));
  } catch {
    return { ok: false, error: "Originaldatei nicht lesbar." };
  }
  // Nur den dokumentierten Bescheid signieren: veränderte Bytes erhielten sonst eine neue, vertrauenswürdige Prüfsumme.
  if (att.kind === "decision" && !(await verifyStoredApplicationPdf(att.id, pdf))) {
    return { ok: false, error: "Der gespeicherte Antragsbescheid stimmt nicht mit der dokumentierten Prüfsumme überein. Bitte den Bescheid neu erzeugen." };
  }

  // Gemeinsamer Kern mit Inventar und Anweisungsvorlage (Bearbeiten + Signieren).
  const result = await applyEditsAndSign(user, input, pdf);
  if (!result.ok) return result;
  const { signed, warning } = result;
  pdf = result.pdf;
  if (pdf.length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "Die bearbeitete PDF-Datei ist größer als 25 MB und wurde nicht gespeichert.",
    };
  }

  const noun = signed ? "signiert" : "bearbeitet";

  if (mode === "replace") {
    const saved = await saveAntragBuffer(card.id, att.filename, pdf, "application/pdf");
    const oldPath = att.path;
    // Prüfsumme des Originals außerhalb der Kartensperre ermitteln (Protokoll oder Platte).
    const beforeSha = await prehashStoredFile("attachments", att.id, oldPath);
    try {
      await db.transaction(async (tx) => {
        const current = await lockPdfSource(tx, user.id, board.id, card.id, att, "replace");
        if (current.path !== oldPath) throw new PdfSaveRejected(PDF_CHANGED);
        await tx
          .update(attachments)
          .set({
            path: saved.relPath,
            size: saved.size,
            mime: "application/pdf",
            uploadedAt: new Date(),
            uploadedBy: user.id,
          })
          .where(eq(attachments.id, att.id));
        await tx
          .update(cards)
          .set({ updatedAt: new Date() })
          .where(eq(cards.id, card.id));
        await tx.insert(cardActivity).values({
          cardId: card.id,
          userId: user.id,
          type: "attachment_added",
          detail: `PDF ${noun} (Original ersetzt): ${describeCardFile({ ...att, size: saved.size })} (vorher ${formatFileSize(att.size)})`,
        });
        await logFileEvent(tx, { ...cardFileFields({ ...att, folderId: current.folderId, path: saved.relPath, size: saved.size, mime: "application/pdf" }), action: signed ? "sign_replace" : "edit_replace", actor: userActor(user.id), boardId: board.id, sha256: saved.sha256,
          details: { source: "web", before: { kind: att.kind, uploadPurpose: att.uploadPurpose ?? null, size: att.size, mime: att.mime, sha256: beforeSha } } });
        // In derselben Transaktion: Sonst wiese der Download den neuen Bescheid bis zur
        // (womöglich fehlschlagenden) Nachbuchung als „verändert“ ab.
        if (att.kind === "decision") await recordDecisionHash(card.id, att.id, pdf, tx);
      });
    } catch (error) {
      await deleteStoredFile(saved.relPath);
      if (error instanceof PdfSaveRejected) return { ok: false, error: error.message };
      console.error("[pdf-edit] replace failed:", pdfErrorSummary(error));
      return { ok: false, error: "Die PDF-Datei konnte nicht gespeichert werden." };
    }
    await deleteStoredFile(oldPath);
    revalidatePath(`/intern/card/${card.id}`);
    return { ok: true, attachmentId: att.id, signed, warning };
  }

  const newName = withSuffix(att.filename, noun);
  const saved = await saveAntragBuffer(card.id, newName, pdf, "application/pdf");
  let attachmentId: number;
  try {
    attachmentId = await db.transaction(async (tx) => {
      const current = await lockPdfSource(tx, user.id, board.id, card.id, att, "new");
      if (current.path !== att.path) throw new PdfSaveRejected(PDF_CHANGED);
      const [inserted] = await tx
        .insert(attachments)
        .values({
          cardId: card.id,
          kind: "other",
          // Zweck übernehmen: Eine Kopie einer intern erzeugten Anweisung bleibt intern
          // (isPublicStatusAttachment), eine Quittungskopie bleibt eine Quittung.
          uploadPurpose: att.uploadPurpose ?? null,
          filename: newName,
          folderId: current.folderId,
          path: saved.relPath,
          mime: "application/pdf",
          size: saved.size,
          uploadedBy: user.id,
        })
        .returning();
      await tx
        .update(cards)
        .set({ updatedAt: new Date() })
        .where(eq(cards.id, card.id));
      await tx.insert(cardActivity).values({
        cardId: card.id,
        userId: user.id,
        type: "attachment_added",
        detail: `PDF ${noun} (neue Datei): ${describeCardFile(inserted)} · Quelle: ${att.filename}`,
      });
      await logFileEvent(tx, { ...cardFileFields(inserted), action: signed ? "sign_new" : "edit_new", actor: userActor(user.id), boardId: board.id, sha256: saved.sha256,
        details: { source: "web", sourceFile: { fileId: att.id, filename: att.filename, kind: att.kind, uploadPurpose: att.uploadPurpose ?? null } } });
      return inserted.id;
    });
  } catch (error) {
    await deleteStoredFile(saved.relPath);
    if (error instanceof PdfSaveRejected) return { ok: false, error: error.message };
    console.error("[pdf-edit] create copy failed:", pdfErrorSummary(error));
    return { ok: false, error: "Die PDF-Kopie konnte nicht gespeichert werden." };
  }
  revalidatePath(`/intern/card/${card.id}`);
  return { ok: true, attachmentId, signed, warning };
}
