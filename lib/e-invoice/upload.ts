// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Gemeinsamer Eingang für Quittungen und Rechnungen (Karte, Status-Link,
 * Kassenbuch): PDF wie bisher oder E-Rechnung als XML. Aus einer XML-Rechnung
 * entsteht eine lesbare PDF-Fassung; das Original bleibt bytegleich erhalten.
 * Alles hier läuft VOR der jeweiligen Datenbanktransaktion.
 */
import { MAX_UPLOAD_BYTES, PDF_MIME } from "@/lib/constants";
import { deleteStoredFile, displayFileName, resolveMime, saveAntragBuffer, validateUpload, type StoredFile } from "@/lib/attachments";
import { readEmbeddedInvoice } from "./embedded";
import { INVOICE_XML_MIME, isInvoiceXmlName, originalInvoiceName } from "./files";
import { parseInvoiceXml } from "./parse";
import { renderInvoicePdf } from "./pdf";
import { presentInvoice } from "./present";
import { invoiceKey, summarizeInvoice, type InvoiceSummary } from "./summary";
import { EInvoiceError, MAX_INVOICE_XML_BYTES } from "./xml";

export { EInvoiceError };

export type PreparedReceipt = { filename: string; pdf: Buffer; invoice: InvoiceSummary | null; original: Buffer | null };
export type StoredReceipt = StoredFile & { invoice: InvoiceSummary | null; original: StoredFile | null };

const isXml = (file: File) => isInvoiceXmlName(file.name) || ["text/xml", "application/xml"].includes(resolveMime(file));

/** Fehlermeldung oder null; erlaubt PDF und E-Rechnungen als XML. */
export function validateReceiptUpload(file: File): string | null {
  if (!isXml(file)) return validateUpload(file, PDF_MIME) === "Dateityp nicht erlaubt." ? "Erlaubt sind PDF-Dateien und E-Rechnungen im XML-Format." : validateUpload(file, PDF_MIME);
  if (!file.size) return "Keine Datei ausgewählt.";
  if (file.size > MAX_INVOICE_XML_BYTES) return `Die E-Rechnung ist zu groß (max. ${MAX_INVOICE_XML_BYTES / 1024 / 1024} MB).`;
  return null;
}

/** Wirft `EInvoiceError` mit einer verständlichen Meldung, wenn die XML-Datei keine lesbare Rechnung ist. */
export async function prepareReceipt(file: File): Promise<PreparedReceipt> {
  const bytes = Buffer.from(await file.arrayBuffer()), filename = displayFileName(file.name);
  if (!isXml(file)) return { filename, pdf: bytes, invoice: await readEmbeddedInvoice(bytes), original: null };
  const parsed = parseInvoiceXml(bytes), invoice = summarizeInvoice(parsed, false);
  const pdf = Buffer.from(await renderInvoicePdf(presentInvoice(parsed, invoice)));
  if (pdf.length > MAX_UPLOAD_BYTES) throw new EInvoiceError("Die lesbare Fassung dieser E-Rechnung wäre größer als 25 MB. Bitte die Rechnung mit kleineren Anhängen anfordern.");
  return { filename: displayFileName(`${filename.replace(/\.xml$/i, "") || "E-Rechnung"}.pdf`), pdf, invoice, original: bytes };
}

/** Datei(en) einer Karte speichern. Bei einem Fehler bleibt keine Datei zurück. */
export async function saveCardReceipt(cardId: number, file: File): Promise<StoredReceipt> {
  const prepared = await prepareReceipt(file);
  const saved = await saveAntragBuffer(cardId, prepared.filename, prepared.pdf, PDF_MIME[0]);
  try {
    const original = prepared.original ? await saveAntragBuffer(cardId, originalInvoiceName(prepared.filename), prepared.original, INVOICE_XML_MIME) : null;
    return { ...saved, invoice: prepared.invoice, original };
  } catch (error) {
    await deleteStoredFile(saved.relPath);
    throw error;
  }
}

export async function removeStoredReceipt(saved: { relPath: string; original?: { relPath: string } | null }): Promise<void> {
  await deleteStoredFile(saved.relPath);
  if (saved.original) await deleteStoredFile(saved.original.relPath);
}

/** Spalten der Anhangszeile für Rechnungsdaten und Original. */
export function invoiceColumns(saved: { invoice?: InvoiceSummary | null; original?: StoredFile | null }) {
  return {
    invoice: saved.invoice ?? null, invoiceKey: saved.invoice ? invoiceKey(saved.invoice) : null,
    originalPath: saved.original?.relPath ?? null, originalSize: saved.original?.size ?? null, originalSha256: saved.original?.sha256 ?? null,
  };
}
