// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { parseInvoiceXml } from "./parse";
import { summarizeInvoice, type InvoiceSummary } from "./summary";

const MAX_PARALLEL = 2, MAX_WAITING = 20, TIMEOUT_MS = 15_000;
let active = 0;
const waiting: (() => void)[] = [];

/** Dateianhänge brauchen einen (evtl. komprimierten) Eintrag im PDF; ohne beides entfällt die Prüfung. */
const mayContainFiles = (bytes: Buffer) => bytes.includes("/EmbeddedFile") || bytes.includes("/ObjStm");

type WorkerInput = { mode: "xml"; bytes: Uint8Array } | { mode: "pages"; bytes: Uint8Array; maxPages: number };
type WorkerResult = { bytes: Uint8Array; pages?: number };
/** Fremde PDFs öffnet nur dieser begrenzte Worker, nie der Serverprozess selbst. null = nicht lesbar. */
async function openPdf(workerData: WorkerInput): Promise<WorkerResult | null> {
  // Ein frei werdender Platz geht direkt an den nächsten Wartenden über (active bleibt dann gleich).
  if (active >= MAX_PARALLEL) {
    if (waiting.length >= MAX_WAITING) return null;
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else active++;
  let worker: Worker | undefined, timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise((resolve) => {
      worker = new Worker(join(process.cwd(), "scripts/e-invoice-worker.mjs"), { workerData, execArgv: [], env: {}, stdout: true, stderr: true, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 } });
      worker.stdout.resume();
      worker.stderr.resume();
      timer = setTimeout(() => resolve(null), TIMEOUT_MS);
      worker.once("message", (message: WorkerResult | null) => resolve(message));
      worker.once("error", () => resolve(null));
      worker.once("exit", () => resolve(null));
    });
  } finally {
    clearTimeout(timer);
    await worker?.terminate().catch(() => undefined);
    const next = waiting.shift();
    if (next) next(); else active--;
  }
}

/** In der XML-Datei eingebettetes PDF, neu geschrieben und gefahrlos anfügbar; null, wenn es nicht darstellbar ist. */
export async function readEmbeddedPages(bytes: Uint8Array, maxPages: number): Promise<{ bytes: Uint8Array; pages: number } | null> {
  const result = await openPdf({ mode: "pages", bytes, maxPages });
  return result?.pages ? { bytes: result.bytes, pages: result.pages } : null;
}

/**
 * Rechnungsdaten eines ZUGFeRD-/Factur-X-PDFs oder null für ein normales PDF.
 * Wirft nie: Ein PDF bleibt immer hochladbar, auch wenn die eingebettete Datei
 * veraltet (ZUGFeRD 1.0) oder unlesbar ist.
 */
export async function readEmbeddedInvoice(bytes: Buffer): Promise<InvoiceSummary | null> {
  try {
    if (!mayContainFiles(bytes)) return null;
    const xml = await openPdf({ mode: "xml", bytes });
    return xml ? summarizeInvoice(parseInvoiceXml(xml.bytes), true) : null;
  } catch {
    return null;
  }
}
