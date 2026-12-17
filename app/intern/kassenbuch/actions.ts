// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { moveToTrash } from "@/lib/trash";
import { redirect } from "next/navigation";
import { requireAdmin, requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { cashbooks, cashbookEntries } from "@/lib/db/schema";
import { deleteStoredFile, validateUploadContent, receiptFileName } from "@/lib/attachments";
import { PDF_MIME } from "@/lib/constants";
import { createSlotLimiter } from "@/lib/concurrency";
import { rateLimit } from "@/lib/rate-limit";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE } from "@/lib/reports/limits";
import { reportErrorMessage } from "@/lib/reports/errors";
import type { CashbookConfig, CashbookRole } from "@/lib/cashbook-types";
import { liveCashbookActor, lockEntryInBook, requireCashbook, requireCashbookEntry } from "@/lib/cashbook/access";
import { cashbookUploadSlots } from "@/lib/cashbook/file-limits";
import { cashbookCandidates } from "@/lib/cashbook/projection";
import { currentVersion, versionPayload } from "@/lib/application-portal/versions";
import { saveCashbookConfig, saveCashbookDraft, saveCashbookGrant, transitionCashbook, correctCashbookEntry, markCashbookInstructionIncorrect, activity } from "@/lib/cashbook/service";
import { replaceInstructionFiles, removeReplacedInstructions } from "@/lib/cashbook/instruction-files";
import { generateCashbookPdf, signCashbookPdf, prepareSecondCashbookSignature, storeCashbookFile } from "@/lib/cashbook/files";
import { addWorkingFile, addWorkingLink, removeWorkingFile } from "@/lib/cashbook/working-files";
import type { SavePdfInput, SavePdfResult } from "@/app/intern/card/[id]/pdf-actions";
export type CashbookActionState = {
    error?: string;
    success?: string;
    id?: number;
    fields?: string[];
};
function refresh() { revalidatePath("/intern/kassenbuch", "layout"); }
/** Fachliche Meldungen durchreichen, technische (DB, Datei, Laufzeit, Bibliotheken) nicht: Diese enthalten Query-Parameter oder Pfade. */
const userMessage = (error: unknown, fallback: string) => reportErrorMessage(error, fallback, "cashbook-action");
async function run(action: () => Promise<number | void>): Promise<CashbookActionState> { try {
    const id = await action();
    refresh();
    return { success: "Gespeichert.", ...(id ? { id } : {}) };
}
catch (error) {
    return { error: error instanceof z.ZodError ? "Bitte alle Einstellungen prüfen: Eine Eingabe ist ungültig oder zu lang." : userMessage(error, "Speichern fehlgeschlagen. Bitte aktualisieren und erneut versuchen.") };
} }
export async function configCashbookAction(id: number, revision: number, config: CashbookConfig, financeBoardId?:number|null, year?:number, accountId?:number|null) { const user = await requireUser(); await requireCashbook(user, id, "manage"); return run(() => saveCashbookConfig(user, id, revision, { ...config, templatePath: null, mapping: {} }, financeBoardId, year, accountId)); }
export async function grantCashbookAction(id: number, kind: "user" | "group", subjectId: number, access: "read" | "write" | "remove") { const user = await requireUser(); if (!["user", "group"].includes(kind) || !["read", "write", "remove"].includes(access) || !Number.isSafeInteger(subjectId) || subjectId < 1)
    return { error: "Ungültige Freigabe." }; return run(() => saveCashbookGrant(user, id, kind, subjectId, access)); }
export async function draftCashbookAction(bookId: number, id: number | null, revision: number, data: unknown, role: CashbookRole) { const user = await requireUser(); return run(() => saveCashbookDraft(user, bookId, id, revision, data, role)); }
export async function transitionCashbookAction(id: number, revision: number, action: "submit" | "return" | "authorize" | "office" | "bookingDate" | "resolveFlag", options: {
    secondSignerId?: number;
    comment?: string;
    date?: string;
    done?: boolean;
}) { const user = await requireUser(); if (!["submit", "return", "authorize", "office", "bookingDate", "resolveFlag"].includes(action))
    return { error: "Ungültige Aktion." }; return run(() => transitionCashbook(user, id, revision, action, options)); }
export async function correctCashbookAction(id: number, revision: number, data: unknown, reason: string, confirmation: string) { const user = await requireUser(); return run(() => correctCashbookEntry(user, id, revision, data, reason, confirmation)); }
const CASHBOOK_PDF_SAVE_LIMIT_MESSAGE = "Zu viele Bearbeitungen in kurzer Zeit. Bitte einen Moment warten.";
const CASHBOOK_RENDER_BUSY_MESSAGE = "Gerade werden zu viele Anweisungen erzeugt. Bitte kurz warten und erneut versuchen.";
const cashbookRenderSlots = createSlotLimiter({ global: 2, perKey: 1 });
async function withCashbookRenderLimit<T>(userId: number, work: () => Promise<T>): Promise<T> {
  if (!allowReport(userId)) throw new Error(REPORT_RATE_LIMIT_MESSAGE);
  const release = cashbookRenderSlots.tryAcquire(`user:${userId}`);
  if (!release) throw new Error(CASHBOOK_RENDER_BUSY_MESSAGE);
  try { return await work(); } finally { release(); }
}
export async function generateCashbookAction(id: number, revision: number) { const user = await requireUser(); return run(() => withCashbookRenderLimit(user.id, async () => { await generateCashbookPdf(user, id, revision); })); }
export async function prepareSecondCashbookSignatureAction(id: number, revision: number, details: unknown) {
  const user = await requireUser();
  if (!rateLimit(`pdf-save:${user.id}`, 30, 60_000)) return { error: CASHBOOK_PDF_SAVE_LIMIT_MESSAGE };
  return run(async () => { await prepareSecondCashbookSignature(user, id, revision, details); });
}
export async function signCashbookAction(id: number, revision: number, input: SavePdfInput): Promise<SavePdfResult> { const user = await requireUser(); if (!rateLimit(`pdf-save:${user.id}`, 30, 60_000))
    return { ok: false, error: CASHBOOK_PDF_SAVE_LIMIT_MESSAGE }; if (!input.signature || input.edits?.fields?.length || input.edits?.texts?.length)
    return { ok: false, error: "Dieses Formular darf ausschließlich unterschrieben werden." }; try {
    await signCashbookPdf(user, id, revision, input.signature.placement);
    refresh();
    return { ok: true, attachmentId: id, signed: true };
}
catch (error) {
    return { ok: false, error: userMessage(error, "Unterschrift fehlgeschlagen.") };
} }
export async function uploadBusinessReceiptAction(id: number, revision: number, _previous: CashbookActionState, data: FormData) {
  const user = await requireUser();
  const { entry, book } = await requireCashbookEntry(user, id);
  await requireCashbook(user, book.id, "write");
  if (entry.creatorId !== user.id || entry.state !== "draft" || !entry.data.business || entry.revision !== revision)
    return { error: "Der Geschäftsbedarfsentwurf ist nicht bearbeitbar." };
  const file = data.get("file");
  if (!(file instanceof File)) return { error: "Bitte eine Quittung auswählen." };
  const release = cashbookUploadSlots.tryAcquire(`user:${user.id}`);
  if (!release) return { error: "Gerade werden zu viele Dateien hochgeladen. Bitte kurz warten und erneut versuchen." };
  try {
    const invalid = await validateUploadContent(file, PDF_MIME);
    if (invalid) return { error: invalid };
    const stored = await storeCashbookFile(book.id, id, Buffer.from(await file.arrayBuffer()), receiptFileName(entry.data.number, entry.files.filter(f => f.kind === "receipt").length + 1, file.name, "application/pdf"), "receipt");
    const result = await run(async () => {
      await db.transaction(async (tx) => {
        await tx.select({id:cashbooks.id}).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id,book.id))).for("share");
        await requireCashbook(await liveCashbookActor(tx,user),book.id,"write",tx);
        const fresh = await lockEntryInBook(tx, id, book.id);
        if (fresh.state !== "draft" || fresh.revision !== revision) throw new Error("Der Vorgang wurde geändert.");
        await tx.update(cashbookEntries).set({ files: [...replaceInstructionFiles(fresh.files), stored], firstSignedAt: null, secondSignedAt: null, revision: revision + 1 }).where(eq(cashbookEntries.id, id));
        await activity(tx, user, book.id, id, "receipt_uploaded", { filename: stored.filename, sha256: stored.sha256 });
      });
    });
    if (result.error) await deleteStoredFile(stored.path);
    else await removeReplacedInstructions(entry.files);
    return result;
  } finally {
    release();
  }
}

export async function removeBusinessReceiptAction(id: number, revision: number, fileId: string) {
  const user = await requireUser();
  const { entry, book } = await requireCashbookEntry(user, id);
  await requireCashbook(user, book.id, "write");
  if (entry.creatorId !== user.id || !entry.data.business) return { error: "Dieser Quittungsentwurf ist nicht bearbeitbar." };
  return run(async () => {
    await db.transaction(async tx => {
      await tx.select({id:cashbooks.id}).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id,book.id))).for("share");
      await requireCashbook(await liveCashbookActor(tx,user),book.id,"write",tx);
      const current = await lockEntryInBook(tx, id, book.id);
      if (current.state !== "draft" || current.revision !== revision) throw new Error("Der Vorgang wurde geändert oder bereits vorgelegt.");
      const receipt = current.files.find(file => file.id === fileId && file.kind === "receipt" && !file.obsolete);
      if (!receipt) throw new Error("Die Quittung ist nicht mehr verfügbar.");
      await tx.update(cashbookEntries).set({ files: replaceInstructionFiles(current.files).map(file => file.id === fileId ? { ...file, obsolete: true } : file), firstSignedAt: null, secondSignedAt: null, revision: revision + 1 }).where(eq(cashbookEntries.id, id));
      await activity(tx, user, book.id, id, "receipt_removed", { filename: receipt.filename, fileId });
    });
    await removeReplacedInstructions(entry.files);
  });
}

export async function markCashbookInstructionIncorrectAction(id: number, revision: number, confirmation: string, reason: string) {
  const user = await requireUser();
  return run(() => markCashbookInstructionIncorrect(user,id,revision,confirmation,reason));
}

export async function prepareCashbookSignatureAction(id: number, revision: number, details: unknown) {
  const user = await requireUser();
  try {
    const { entry } = await requireCashbookEntry(user, id);
    if (entry.state === "draft") {
      return await withCashbookRenderLimit(user.id, () => generateCashbookPdf(user, id, revision, details));
    }
    if (!rateLimit(`pdf-save:${user.id}`, 30, 60_000)) return { error: CASHBOOK_PDF_SAVE_LIMIT_MESSAGE };
    return await prepareSecondCashbookSignature(user, id, revision, details);
  } catch (error) { return { error: userMessage(error, "Unterschrift konnte nicht vorbereitet werden.") }; }
}

export async function trashCashbookAction(id:number,confirmation?:string,cashbookName?:string){
 const user=await requireAdmin();
 try{await moveToTrash(user,"cashbook",id,confirmation,{cashbookName});}catch(error){return {error:userMessage(error,"Verschieben in den Papierkorb fehlgeschlagen.")};}
 refresh();revalidatePath("/admin/kassenbuecher");revalidatePath("/admin/papierkorb");redirect("/intern/kassenbuch");
}

/**
 * Antragsportal: Überweisungsdaten (nur Kontoinhaber, IBAN, Bank) aus Anlage B der
 * aktuellen Fassung. Nur für Anträge, die in diesem Kassenbuch auswählbar sind.
 */
export async function annexBPayeeAction(bookId: number, cardId: number): Promise<{ holder?: string; iban?: string; bank?: string; error?: string }> {
  const user = await requireUser();
  const { book } = await requireCashbook(user, bookId, "write");
  const candidate = (await cashbookCandidates(user, book)).find((entry) => entry.id === cardId);
  if (!candidate) return { error: "Dieser Antrag ist in diesem Kassenbuch nicht auswählbar." };
  // Board field visibility: without a visible Anlage B the payee stays hidden.
  if (!candidate.hasAnnexB) return { error: "Dieser Antrag hat keine Überweisungsdaten aus Anlage B." };
  const version = await currentVersion(cardId);
  const payee = version ? versionPayload(version).payee : null;
  if (!payee) return { error: "Dieser Antrag hat keine Überweisungsdaten aus Anlage B." };
  return { holder: payee.holder, iban: payee.iban, bank: payee.bank };
}
export async function addWorkingFileAction(entryId: number, _previous: CashbookActionState, data: FormData): Promise<CashbookActionState> {
    const user = await requireUser();
    const file = data.get("file");
    if (!(file instanceof File)) return { error: "Bitte eine Datei auswählen." };
    const release = cashbookUploadSlots.tryAcquire(`user:${user.id}`);
    if (!release) return { error: "Gerade werden zu viele Dateien hochgeladen. Bitte kurz warten und erneut versuchen." };
    try {
      const result = await run(() => addWorkingFile(user, entryId, file));
      return result.error ? result : { success: "Bearbeitungshilfe hochgeladen." };
    } finally {
      release();
    }
}
export async function addWorkingLinkAction(entryId: number, _previous: CashbookActionState, data: FormData): Promise<CashbookActionState> {
    const user = await requireUser();
    const result = await run(() => addWorkingLink(user, entryId, data.get("url"), data.get("label")));
    return result.error ? result : { success: "Link hinzugefügt." };
}
export async function removeWorkingFileAction(entryId: number, fileId: number, confirmation?: string): Promise<CashbookActionState> {
    const user = await requireUser();
    return run(() => removeWorkingFile(user, entryId, fileId, confirmation));
}
