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
import { deleteStoredFile, receiptFileName } from "@/lib/attachments";
import { EInvoiceError, prepareReceipt, validateReceiptUpload } from "@/lib/e-invoice/upload";
import type { CashbookConfig, CashbookFile, CashbookRole } from "@/lib/cashbook-types";
import { requireCashbook, requireCashbookEntry } from "@/lib/cashbook/access";
import { cashbookCandidates } from "@/lib/cashbook/projection";
import { currentVersion, versionPayload } from "@/lib/application-portal/versions";
import { saveCashbookConfig, saveCashbookDraft, saveCashbookGrant, transitionCashbook, correctCashbookEntry, markCashbookInstructionIncorrect, activity } from "@/lib/cashbook/service";
import { replaceInstructionFiles, removeReplacedInstructions } from "@/lib/cashbook/instruction-files";
import { generateCashbookPdf, signCashbookPdf, prepareSecondCashbookSignature, storeCashbookReceipt } from "@/lib/cashbook/files";
import { addWorkingFile, addWorkingLink, removeWorkingFile } from "@/lib/cashbook/working-files";
import { MAX_INCOME_DOCUMENTS, postCashbookIncome, type IncomeUpload, saveCashbookOpeningBalance } from "@/lib/cashbook/income";
import { parseEuroToCents } from "@/lib/money";
import type { SavePdfInput, SavePdfResult } from "@/app/intern/card/[id]/pdf-actions";
export type CashbookActionState = {
    error?: string;
    success?: string;
    id?: number;
    fields?: string[];
};
function refresh() { revalidatePath("/intern/kassenbuch", "layout"); }
/** Fachliche Meldungen durchreichen, technische (DB/Datei) nicht: Diese enthalten Query-Parameter oder Pfade. */
const userMessage = (error: unknown, fallback: string) => error instanceof Error && !("cause" in error) && !("code" in error) ? error.message : fallback;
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
export async function generateCashbookAction(id: number, revision: number) { const user = await requireUser(); return run(async () => { await generateCashbookPdf(user, id, revision); }); }
export async function prepareSecondCashbookSignatureAction(id: number, revision: number, details: unknown) {
  const user = await requireUser();
  return run(async () => { await prepareSecondCashbookSignature(user, id, revision, details); });
}
export async function signCashbookAction(id: number, revision: number, input: SavePdfInput): Promise<SavePdfResult> { const user = await requireUser(); if (!input.signature || input.edits?.fields?.length || input.edits?.texts?.length)
    return { ok: false, error: "Dieses Formular darf ausschließlich unterschrieben werden." }; try {
    await signCashbookPdf(user, id, revision, input.signature.placement);
    refresh();
    return { ok: true, attachmentId: id, signed: true };
}
catch (error) {
    return { ok: false, error: userMessage(error, "Unterschrift fehlgeschlagen.") };
} }
export async function uploadBusinessReceiptAction(id: number, revision: number, _previous: CashbookActionState, data: FormData) { const user = await requireUser(); const { entry, book } = await requireCashbookEntry(user, id); await requireCashbook(user, book.id, "write"); if (entry.creatorId !== user.id || entry.state !== "draft" || !entry.data.business || entry.revision !== revision)
    return { error: "Der Geschäftsbedarfsentwurf ist nicht bearbeitbar." }; const file = data.get("file"); if (!(file instanceof File))
    return { error: "Bitte eine Quittung auswählen." }; const invalid = validateReceiptUpload(file); if (invalid)
    return { error: invalid }; let stored: CashbookFile[]; try { const receipt = await prepareReceipt(file); stored = await storeCashbookReceipt(book.id, id, receipt, receiptFileName(entry.data.number, entry.files.filter(f => f.kind === "receipt").length + 1, receipt.filename)); } catch (error) { return { error: error instanceof EInvoiceError ? error.message : "Die Quittung konnte nicht gespeichert werden." }; } const result = await run(async () => { await db.transaction(async (tx) => { await tx.select({id:cashbooks.id}).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id,book.id))).for("share");await requireCashbook(user,book.id,"write");const [fresh] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))).for("update"); if (fresh.state !== "draft" || fresh.revision !== revision)
    throw new Error("Der Vorgang wurde geändert."); await tx.update(cashbookEntries).set({ files: [...replaceInstructionFiles(fresh.files), ...stored], firstSignedAt: null, secondSignedAt: null, revision: revision + 1 }).where(eq(cashbookEntries.id, id)); await activity(tx, user, book.id, id, "receipt_uploaded", { filename: stored[0].filename, sha256: stored[0].sha256, ...(stored[1] ? { original: { filename: stored[1].filename, sha256: stored[1].sha256 } } : {}) }); }); }); if (result.error)
    for (const file of stored) await deleteStoredFile(file.path); else await removeReplacedInstructions(entry.files); return result; }

export async function removeBusinessReceiptAction(id: number, revision: number, fileId: string) {
  const user = await requireUser();
  const { entry, book } = await requireCashbookEntry(user, id);
  await requireCashbook(user, book.id, "write");
  if (entry.creatorId !== user.id || !entry.data.business) return { error: "Dieser Quittungsentwurf ist nicht bearbeitbar." };
  return run(async () => {
    await db.transaction(async tx => {
      await tx.select({id:cashbooks.id}).from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id,book.id))).for("share");
      await requireCashbook(user,book.id,"write");
      const [current] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))).for("update");
      if (current.state !== "draft" || current.revision !== revision) throw new Error("Der Vorgang wurde geändert oder bereits vorgelegt.");
      const receipt = current.files.find(file => file.id === fileId && file.kind === "receipt" && !file.obsolete);
      if (!receipt) throw new Error("Die Quittung ist nicht mehr verfügbar.");
      await tx.update(cashbookEntries).set({ files: replaceInstructionFiles(current.files).map(file => file.id === fileId || file.originalOf === fileId ? { ...file, obsolete: true } : file), firstSignedAt: null, secondSignedAt: null, revision: revision + 1 }).where(eq(cashbookEntries.id, id));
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
    return entry.state === "draft" ? await generateCashbookPdf(user, id, revision, details) : await prepareSecondCashbookSignature(user, id, revision, details);
  } catch (error) { return { error: userMessage(error, "Unterschrift konnte nicht vorbereitet werden.") }; }
}

export async function trashCashbookAction(id:number,confirmation?:string,cashbookName?:string){
 const user=await requireAdmin();
 try{await moveToTrash(user,"cashbook",id,confirmation,{cashbookName});}catch(error){return {error:error instanceof Error&&!("cause" in error)?error.message:"Verschieben in den Papierkorb fehlgeschlagen."};}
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
  const version = await currentVersion(cardId);
  const payee = version ? versionPayload(version).payee : null;
  if (!payee) return { error: "Dieser Antrag hat keine Überweisungsdaten aus Anlage B." };
  return { holder: payee.holder, iban: payee.iban, bank: payee.bank };
}
export async function addWorkingFileAction(entryId: number, _previous: CashbookActionState, data: FormData): Promise<CashbookActionState> {
    const user = await requireUser();
    const file = data.get("file");
    if (!(file instanceof File)) return { error: "Bitte eine Datei auswählen." };
    const result = await run(() => addWorkingFile(user, entryId, file));
    return result.error ? result : { success: "Bearbeitungshilfe hochgeladen." };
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

/** Einnahme direkt verbindlich buchen (Betrag, Einnahmetitel, „Erhalten von“, Zweck, Buchungstag, optionale Belege). */
export async function postIncomeAction(bookId: number, _previous: CashbookActionState, form: FormData): Promise<CashbookActionState> {
    const user = await requireUser();
    const text = (key: string) => { const value = form.get(key); return typeof value === "string" ? value : ""; };
    const amount = parseEuroToCents(text("amount"));
    if (amount == null || amount < 1) return { error: "Bitte einen gültigen Betrag zwischen 0,01 € und 20.000.000,00 € eingeben." };
    const uploads = form.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);
    if (uploads.length > MAX_INCOME_DOCUMENTS) return { error: `Bitte höchstens ${MAX_INCOME_DOCUMENTS} Belege hochladen.` };
    for (const file of uploads) { const invalid = validateReceiptUpload(file); if (invalid) return { error: `${file.name}: ${invalid}` }; }
    // Vor dem Aufbereiten der Belege: Das Erzeugen lesbarer Fassungen soll nur Berechtigten offenstehen.
    try { await requireCashbook(user, bookId, "write"); } catch (error) { return { error: userMessage(error, "Kein Zugriff auf dieses Kassenbuch.") }; }
    const documents: IncomeUpload[] = [];
    for (const file of uploads) {
        try { const receipt = await prepareReceipt(file); documents.push({ name: receipt.filename, bytes: receipt.pdf, invoice: receipt.invoice, original: receipt.original }); }
        catch (error) { return { error: `${file.name}: ${error instanceof EInvoiceError ? error.message : "Die Datei konnte nicht verarbeitet werden."}` }; }
    }
    return run(() => postCashbookIncome(user, bookId, { amount, budgetTitle: text("budgetTitle"), holder: text("holder"), purpose: text("purpose") }, text("bookingDate"), text("confirmation"), documents));
}
/** Anfangsbestand (Übertrag aus dem Vorjahr) setzen oder entfernen; keine Buchung. */
export async function openingBalanceAction(bookId: number, revision: number, amountText: string, title: string | null): Promise<CashbookActionState> {
    const user = await requireUser();
    const raw = typeof amountText === "string" ? amountText.trim() : "";
    let amount: number | null = null;
    if (raw) {
        const negative = /^[-−]/.test(raw);
        const cents = parseEuroToCents(raw.replace(/^[-−+]\s*/, ""));
        if (cents == null) return { error: "Bitte einen gültigen Anfangsbestand eingeben, z. B. 6.000,00." };
        amount = negative ? -cents : cents;
    }
    return run(() => saveCashbookOpeningBalance(user, bookId, revision, amount, title));
}
