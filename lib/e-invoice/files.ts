// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Dateinamen und Typen rund um E-Rechnungen (browser-tauglich). */
export const INVOICE_XML_MIME = "application/xml";
/** `accept` der Dateiauswahl überall, wo Quittungen und Rechnungen hochgeladen werden. */
export const RECEIPT_ACCEPT = "application/pdf,.pdf,application/xml,text/xml,.xml";
export const isInvoiceXmlName = (name: string) => /\.xml$/i.test(name);
/** Die Originalrechnung heißt wie ihre lesbare Fassung, nur mit der Endung .xml. */
export const originalInvoiceName = (pdfName: string) => `${pdfName.replace(/\.pdf$/i, "")}.xml`;

/** Ergänzt für ZIP und Archiv hinter jeder lesbaren Fassung ihre unveränderte Originalrechnung. */
export function withOriginals<T extends { path: string; filename: string; originalPath: string | null }>(files: readonly T[]): T[] {
  return files.flatMap((file) => (file.originalPath ? [file, { ...file, path: file.originalPath, filename: originalInvoiceName(file.filename), originalPath: null }] : [file]));
}
