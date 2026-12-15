// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Serverseitiges Einbetten von Signaturfeld-Metadaten in von Orlina erzeugte
 * PDFs (`/Info -> /OrlinaSignatureSlots`). Beeinflusst weder Darstellung noch
 * AcroForm-Felder und bleibt bei nachfolgenden Signaturen erhalten.
 */
import { PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import {
  normalizeSignatureSlot,
  ORLINA_SIGNATURE_SLOTS_KEY,
  type SignatureSlot,
} from "@/lib/pdf-signature-slots";

export function embedSignatureSlots(doc: PDFDocument, slots: readonly SignatureSlot[]): void {
  if (!slots.length) return;
  const normalized = slots.map(normalizeSignatureSlot);
  // Stellt sicher, dass das Info-Wörterbuch existiert.
  if (!doc.context.trailerInfo.Info) {
    doc.setCreator(doc.getCreator() || "Orlina");
  }
  const info = doc.context.lookupMaybe(doc.context.trailerInfo.Info, PDFDict);
  if (!info) return;
  info.set(PDFName.of(ORLINA_SIGNATURE_SLOTS_KEY), PDFString.of(JSON.stringify(normalized)));
}
