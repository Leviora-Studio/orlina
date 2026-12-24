// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { PDFDocument, StandardFonts, degrees } from "pdf-lib";
import { db } from "@/lib/db";
import { accounts, cashbooks, cashbookEntries, type User } from "@/lib/db/schema";
import { absPath, deleteStoredFile, saveNamedBuffer } from "@/lib/attachments";
import { decryptUserCert, inspectP12 } from "@/lib/cert";
import { signPdf, signPdfIncremental, appendPdfSignatureDetails, type SignPlacement } from "@/lib/sign";
import { formatDateTime } from "@/lib/dates";
import { placeVisibleBox } from "@/lib/pdf-edit";
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { getReceiptBranding } from "@/lib/receipt-branding";
import { CASHBOOK_SECOND_PLACE_DATE_FIELD, LEGACY_CASHBOOK_SECOND_PLACE_DATE_FIELD, type CashbookFile } from "@/lib/cashbook-types";
import { INVOICE_XML_MIME, originalInvoiceName } from "@/lib/e-invoice/files";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { requireCashbook, requireCashbookEntry } from "./access";
import { renderPurpose, validatePayment, signaturePlaceDateSchema } from "./validation";
import { verifyCashbookFiles } from "./source-files";
import { mergeSinglePdfWidget } from "@/lib/pdf-widget-compat";
import { activity } from "./service";
import { replaceInstructionFiles, removeReplacedInstructions } from "./instruction-files";
import { renderInstructionOrderPdf } from "./instruction-pdf";
import { embedSignatureSlots } from "@/lib/pdf-render/signature-slots";
export async function storeCashbookFile(bookId: number, entryId: number, bytes: Buffer, filename: string, kind: CashbookFile["kind"], mime = "application/pdf"): Promise<CashbookFile> { const saved = await saveNamedBuffer(`cashbooks/${bookId}/${entryId}`, filename, bytes, mime); return { id: randomUUID(), filename, path: saved.relPath, mime: saved.mime, sha256: createHash("sha256").update(bytes).digest("hex"), kind }; }
/** Hochgeladene Quittung im eigenen Bereich des Vorgangs speichern; bei einer XML-Rechnung zusätzlich das unveränderte Original. */
export async function storeCashbookReceipt(bookId: number, entryId: number, receipt: { pdf: Buffer; invoice?: InvoiceSummary | null; original?: Buffer | null }, filename: string): Promise<CashbookFile[]> {
    const file = await storeCashbookFile(bookId, entryId, receipt.pdf, filename, "receipt");
    if (receipt.invoice) file.invoice = receipt.invoice;
    if (!receipt.original) return [file];
    try {
        const original = await storeCashbookFile(bookId, entryId, receipt.original, originalInvoiceName(filename), "invoice_original", INVOICE_XML_MIME);
        return [file, { ...original, originalOf: file.id }];
    } catch (error) {
        await deleteStoredFile(file.path);
        throw error;
    }
}
export async function generateCashbookPdf(user: User, id: number, revision: number, signature?: unknown) {
    const { entry, book } = await requireCashbookEntry(user, id);
    await requireCashbook(user, book.id, "write");
    if (entry.creatorId !== user.id || entry.state !== "draft" || entry.revision !== revision)
        throw new Error("Der Entwurf wurde geändert oder ist gesperrt.");
    const data = validatePayment(entry.data);
    const parsedDetails = signature == null ? null : signaturePlaceDateSchema.safeParse(signature);
    if (parsedDetails && !parsedDetails.success) throw new Error("Bitte Ort und ein gültiges Datum für die eigene Unterschrift eingeben.");
    const details = parsedDetails?.success ? parsedDetails.data : null;
    const signatureData = { ...data, place: details?.place ?? "", date: details?.date ?? "" };
    await verifyCashbookFiles(entry.files.filter(f=>f.kind==="application"||f.kind==="receipt"||f.kind==="invoice_original"));
    if (data.business && !entry.files.some(f => f.kind === "receipt" && !f.obsolete))
        throw new Error("Bitte mindestens eine Quittung für den Geschäftsbedarf hochladen.");
    const receipts = entry.files.filter(f=>f.kind==="receipt"&&!f.obsolete);
    if(!data.business&&(!entry.files.some(f=>f.kind==="application"&&!f.obsolete)||data.receiptIds.some(id=>!receipts.some(f=>f.sourceAttachmentId===id))))throw new Error("Bitte den Entwurf erneut speichern, damit Antrags-PDF und Quittungen ins Kassenbuch kopiert werden.");

    const [account] = book.accountId != null
        ? await db.select({ name: accounts.name, iban: accounts.iban }).from(accounts).where(eq(accounts.id, book.accountId)).limit(1)
        : [];
    const budgetTitles = await getCashbookBudgetTitles(book);
    const budgetTitleLabel = budgetTitles.find(option => option.value === data.budgetTitle)?.label ?? data.budgetTitle;
    const branding = await getReceiptBranding();
    const purpose = renderPurpose(book.config.purposeTemplate, signatureData, receipts.map(r => r.filename));
    const firstPlaceDate = details ? `${details.place}, ${details.date.split("-").reverse().join(".")}` : "";

    const rendered = await renderInstructionOrderPdf({
        accountName: account?.name ?? book.name,
        accountIban: account?.iban ?? null,
        cashbookName: book.name,
        number: data.number,
        budgetTitleLabel,
        amount: data.amount,
        holder: data.holder,
        iban: data.iban,
        bank: data.bank,
        purpose,
        firstRole: entry.role,
        firstPlaceDate,
        branding,
    });
    const secondPlaceDate = rendered.secondPlaceDate;
    if (!secondPlaceDate.length)
        throw new Error("Das zweite Ort-/Datumsfeld konnte nicht positioniert werden.");

    const document = await PDFDocument.load(rendered.bytes, { updateMetadata: false });
    embedSignatureSlots(document, rendered.signatureSlots);
    const form = document.getForm();
    const font = await document.embedFont(StandardFonts.Helvetica);
    // Keep only the second signature's place/date fillable by the server. The
    // signed page contents must never be repainted during the second signature.
    for (const [index,position] of secondPlaceDate.entries()) {
        const signatureField = form.createTextField(index === 0 ? CASHBOOK_SECOND_PLACE_DATE_FIELD : `${CASHBOOK_SECOND_PLACE_DATE_FIELD}_${index}`);
        const target = document.getPages()[position.page];
        const {rect} = placeVisibleBox(target, position, {width:1,height:1});
        signatureField.addToPage(target, {...rect, font, borderWidth:0, rotate:degrees(target.getRotation().angle)});
        signatureField.setFontSize(9.5);
        signatureField.setText("");
        signatureField.enableReadOnly();
        signatureField.updateAppearances(font);
        mergeSinglePdfWidget(document,signatureField);
    }
    const newFiles: CashbookFile[] = [];
    try {
        const generated = await storeCashbookFile(book.id, id, Buffer.from(await document.save({ useObjectStreams: false })), `${data.number}_Anweisung.pdf`, "form");
        generated.secondPlaceDate = secondPlaceDate;
        if (details) generated.signatureDetails = { ...details, userId:user.id };
        newFiles.push(generated);
        await db.transaction(async (tx) => { const [liveBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, book.id))).for("share"); if (liveBook.revision !== book.revision)
            throw new Error("Die Kassenbucheinstellungen wurden geändert. Bitte erneut versuchen."); await requireCashbook(user, book.id, "write"); const [current] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))).for("update"); if (current.revision !== revision || current.state !== "draft")
            throw new Error("Der Entwurf wurde während der Erstellung geändert."); await tx.update(cashbookEntries).set({ files: replaceInstructionFiles(current.files, generated), firstSignedAt: null, secondSignedAt: null, revision: revision + 1 }).where(eq(cashbookEntries.id, id)); await activity(tx, user, book.id, id, details ? "signature_prepared" : "generated", { ...(details ? {after:details} : {}), files: newFiles.map(f => ({ id: f.id, filename: f.filename, sha256: f.sha256 })) }); });
    }
    catch (error) {
        for (const file of newFiles)
            await deleteStoredFile(file.path);
        throw error;
    }
    await removeReplacedInstructions(entry.files);
    return { revision: revision + 1, fileId: newFiles[0].id };
}
/** Only signature-specific details may be added to a submitted, frozen payment. */
export async function prepareSecondCashbookSignature(user: User, id: number, revision: number, raw: unknown) {
    const { entry, book } = await requireCashbookEntry(user, id);
    await requireCashbook(user, book.id, "write");
    if (entry.state !== "submitted" || entry.secondSignerId !== user.id || !entry.firstSignedAt || entry.secondSignedAt || entry.revision !== revision)
        throw new Error("Die zweite Unterschrift ist nicht zur Vorbereitung freigegeben.");
    const parsed = signaturePlaceDateSchema.safeParse(raw);
    if (!parsed.success) throw new Error("Bitte Ort und ein gültiges Datum für die eigene Unterschrift eingeben.");
    const source = entry.files.filter(f => f.kind === "signed" && f.role === entry.role && !f.obsolete).at(-1)
        ?? entry.files.filter(f => f.kind === "prepared" && !f.obsolete).at(-1);
    const positions = source?.secondPlaceDate ?? entry.files.find(f => f.kind === "form" && !f.obsolete)?.secondPlaceDate;
    if (!source || !positions?.length) throw new Error("Das Ort-/Datumsfeld ist nicht verfügbar. Bitte zur Überarbeitung zurückgeben und das Formular neu erstellen lassen.");
    const bytes = await readFile(absPath(source.path));
    if (createHash("sha256").update(bytes).digest("hex") !== source.sha256) throw new Error("Die gespeicherte Datei wurde verändert.");
    const details = { ...parsed.data, userId: user.id };
    // Reprepare from the exact signed prefix, so a changed place/date does not accumulate.
    const firstSignature = source.firstSignature ?? { byteLength: bytes.length, sha256: source.sha256 };
    if (!Number.isSafeInteger(firstSignature.byteLength) || firstSignature.byteLength < 1 || firstSignature.byteLength > bytes.length)
        throw new Error("Die erste Unterschrift ist nicht verfügbar.");
    const firstSignedBytes = bytes.subarray(0, firstSignature.byteLength);
    if (createHash("sha256").update(firstSignedBytes).digest("hex") !== firstSignature.sha256)
        throw new Error("Die erste Unterschrift stimmt nicht mit dem gespeicherten Stand überein.");
    const prepared = await appendPdfSignatureDetails(firstSignedBytes, [CASHBOOK_SECOND_PLACE_DATE_FIELD, LEGACY_CASHBOOK_SECOND_PLACE_DATE_FIELD], `${details.place}, ${details.date.split("-").reverse().join(".")}`);
    const file = await storeCashbookFile(book.id, id, prepared, `${entry.data.number}_Anweisung.pdf`, "prepared");
    file.signatureDetails = details;
    file.secondPlaceDate = positions;
    file.firstSignature = firstSignature;
    try {
        await db.transaction(async tx => {
            const [liveBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, book.id))).for("share");
            if (liveBook.revision !== book.revision) throw new Error("Die Kassenbucheinstellungen wurden geändert. Bitte neu laden.");
            await requireCashbook(user, book.id, "write");
            const [current] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))).for("update");
            if (current.state !== "submitted" || current.secondSignerId !== user.id || current.secondSignedAt || current.revision !== revision) throw new Error("Der Vorgang wurde inzwischen geändert.");
            await tx.update(cashbookEntries).set({ files: replaceInstructionFiles(current.files, file), revision: revision + 1 }).where(eq(cashbookEntries.id, id));
            await activity(tx, user, book.id, id, "signature_prepared", { after: parsed.data, fileId: file.id, sha256: file.sha256 });
        });
    } catch (error) {
        await deleteStoredFile(file.path);
        throw error;
    }
    await removeReplacedInstructions(entry.files);
    return { revision: revision + 1, fileId: file.id };
}

export async function signCashbookPdf(user: User, id: number, revision: number, placement: SignPlacement) {
    const { entry, book } = await requireCashbookEntry(user, id);
    await requireCashbook(user, book.id, "write");
    const first = entry.state === "draft" && entry.creatorId === user.id, second = entry.state === "submitted" && entry.secondSignerId === user.id;
    if (!first && !second || entry.revision !== revision || second && (!entry.firstSignedAt || !!entry.secondSignedAt))
        throw new Error("Diese Unterschrift ist nicht freigegeben.");
    const source = second ? entry.files.filter(f => f.kind === "prepared" && !f.obsolete && f.signatureDetails?.userId === user.id).at(-1) : entry.files.find(f => f.kind === "form" && !f.obsolete);
    if (!source || source.signatureDetails?.userId !== user.id)
        throw new Error(second ? "Bitte zuerst den eigenen Ort und das Datum ins Formular übernehmen." : "Bitte zuerst Ort und Datum für die eigene Unterschrift eingeben.");
    const cert = decryptUserCert(user);
    if (!cert)
        throw new Error("Bitte ein Signaturzertifikat im Konto hinterlegen.");
    const info = inspectP12(cert.p12, cert.passphrase);
    const now = new Date();
    if (now < info.notBefore || now > info.notAfter)
        throw new Error("Das Signaturzertifikat ist zeitlich nicht gültig.");
    if (!placement || !Number.isInteger(placement.page) || placement.page < 0 || [placement.xRatio, placement.yRatio, placement.wRatio, placement.hRatio].some(v => !Number.isFinite(v) || v < 0 || v > 1))
        throw new Error("Ungültiger Signaturbereich.");
    const bytes = await readFile(absPath(source.path));
    if (createHash("sha256").update(bytes).digest("hex") !== source.sha256)
        throw new Error("Die gespeicherte Datei stimmt nicht mit dem dokumentierten Stand überein.");
    const opts = { ...cert, signerName: user.certSubject?.trim() || user.name || user.username, dateLabel: formatDateTime(now), placement };
    const signed = await (second ? signPdfIncremental : signPdf)(bytes, opts);
    const file = await storeCashbookFile(book.id, id, signed, `${entry.data.number}_Anweisung.pdf`, "signed");
    file.signatureDetails = source.signatureDetails;
    file.secondPlaceDate = source.secondPlaceDate;
    file.firstSignature = first ? { byteLength: signed.length, sha256: file.sha256 } : source.firstSignature;
    file.role = first ? entry.role : entry.role === "speaker" ? "finance" : "speaker";
    try {
        await db.transaction(async (tx) => { const [liveBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, book.id))).for("share"); if (liveBook.revision !== book.revision)
            throw new Error("Die Kassenbucheinstellungen wurden geändert. Bitte erneut versuchen."); await requireCashbook(user, book.id, "write"); const [current] = await tx.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id, id))).for("update"); if (current.revision !== revision || current.state !== entry.state || second && (current.secondSignerId !== user.id || !!current.secondSignedAt))
            throw new Error("Der Vorgang wurde während der Unterschrift geändert."); await tx.update(cashbookEntries).set({ files: replaceInstructionFiles(current.files, file), ...(first ? { firstSignedAt: now } : { secondSignedAt: now }), revision: revision + 1 }).where(eq(cashbookEntries.id, id)); await activity(tx, user, book.id, id, "signed", { role: file.role, fileId: file.id, sha256: file.sha256, ...(file.signatureDetails ? { after: { place: file.signatureDetails.place, date: file.signatureDetails.date } } : {}) }); });
    }
    catch (error) {
        await deleteStoredFile(file.path);
        throw error;
    }
    await removeReplacedInstructions(entry.files);
}
