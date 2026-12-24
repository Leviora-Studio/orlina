// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Öffnet fremde PDFs für E-Rechnungen außerhalb des Serverprozesses:
 * - "xml": holt die Rechnungs-XML aus einem ZUGFeRD-/Factur-X-PDF.
 * - "pages": schreibt ein in der XML eingebettetes PDF ohne komprimierte
 *   Objektströme neu, damit der Server es gefahrlos anfügen kann.
 * Nur Bytes, kein Rendern, kein Netzwerk.
 */
import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";

globalThis.fetch = async () => {
  throw new Error("Network access disabled");
};
// Kleine Dateien können sich beim Entpacken auf Gigabytes aufblähen, und die
// Speichergrenze eines Workers erfasst Bytefelder nicht. Beide PDF-Bibliotheken
// entpacken in JavaScript; hier ist nach insgesamt 256 MB Schluss.
const MAX_ALLOCATED = 256 * 1024 * 1024;
let allocated = 0;
globalThis.Uint8Array = new Proxy(Uint8Array, {
  construct(target, args, newTarget) {
    if (typeof args[0] === "number" && args[0] > 65_536 && (allocated += args[0]) > MAX_ALLOCATED) throw new RangeError("PDF too large when unpacked");
    return Reflect.construct(target, args, newTarget === globalThis.Uint8Array ? target : newTarget);
  },
});

const NAMES = new Set(["factur-x.xml", "zugferd-invoice.xml", "xrechnung.xml"]);
async function embeddedXml(bytes) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, useWorkerFetch: false, useWasm: false, isOffscreenCanvasSupported: false, isImageDecoderSupported: false });
  try {
    const attachments = Object.values((await (await task.promise).getAttachments()) ?? {});
    const file = attachments.find((entry) => NAMES.has(String(entry.filename ?? "").toLowerCase()) && entry.content?.length);
    return file ? { bytes: new Uint8Array(file.content) } : null;
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
async function plainPages(bytes, maxPages) {
  const { PDFDocument } = createRequire(import.meta.url)("pdf-lib/dist/pdf-lib.min.js");
  const source = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  const pages = source.getPageCount();
  if (!pages || pages > maxPages) return null;
  const out = await PDFDocument.create();
  for (const page of await out.copyPages(source, source.getPageIndices())) out.addPage(page);
  return { bytes: await out.save({ useObjectStreams: false }), pages };
}

let result = null;
try {
  result = workerData.mode === "pages" ? await plainPages(workerData.bytes, workerData.maxPages) : await embeddedXml(workerData.bytes);
} catch {
  // Beschädigt, verschlüsselt oder zu groß: Der Aufrufer behandelt die Datei als nicht lesbar.
}
parentPort.postMessage(result);
