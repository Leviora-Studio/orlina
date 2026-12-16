// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";

export type PdfTextResult = {
  totalPages: number;
  pages: {
    page: number;
    text: string;
    formFields: { name: string; type: string; value: string }[];
    hasText: boolean;
  }[];
  text: string;
  nextPage: number | null;
  truncated: boolean;
  warnings: string[];
};
export class PdfTextError extends Error {
  constructor(
    message: string,
    public status = 422,
  ) {
    super(message);
  }
}

const MAX_ACTIVE = 2;
const MAX_ACTIVE_PER_USER = 1;
type SlotState = typeof globalThis & {
  __orlinaPdfTextActive?: number;
  __orlinaPdfTextUsers?: Map<string, number>;
};

/**
 * Reserve one of the two process-wide extraction slots (and the caller's single
 * per-user slot) before any file is read into memory. Returns a release
 * function; throws 429 when the process or the user is already busy.
 */
export function acquirePdfTextSlot(userKey?: string | number): () => void {
  const state = globalThis as SlotState;
  const users = (state.__orlinaPdfTextUsers ??= new Map());
  const key = userKey == null ? null : String(userKey);
  if ((state.__orlinaPdfTextActive ?? 0) >= MAX_ACTIVE || (key != null && (users.get(key) ?? 0) >= MAX_ACTIVE_PER_USER))
    throw new PdfTextError(
      "PDF-Verarbeitung ausgelastet. Bitte später erneut versuchen.",
      429,
    );
  state.__orlinaPdfTextActive = (state.__orlinaPdfTextActive ?? 0) + 1;
  if (key != null) users.set(key, (users.get(key) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    state.__orlinaPdfTextActive = Math.max(0, (state.__orlinaPdfTextActive ?? 1) - 1);
    if (key != null) {
      const left = (users.get(key) ?? 1) - 1;
      if (left > 0) users.set(key, left);
      else users.delete(key);
    }
  };
}

/** Limit CPU time, concurrent extraction and worker memory for untrusted PDFs. */
export async function extractPdfText(
  bytes: Uint8Array,
  startPage = 1,
  pageLimit = 10,
  options: { slotHeld?: boolean; transfer?: boolean } = {},
): Promise<PdfTextResult> {
  if (
    !Number.isInteger(startPage) ||
    startPage < 1 ||
    !Number.isInteger(pageLimit) ||
    pageLimit < 1 ||
    pageLimit > 20
  )
    throw new PdfTextError("Ungültige Seitenauswahl.", 400);
  if (bytes.length > MAX_UPLOAD_BYTES)
    throw new PdfTextError("PDF größer als 25 MiB.", 413);
  // Callers that read a file first reserve the slot beforehand (slotHeld).
  const release = options.slotHeld ? () => {} : acquirePdfTextSlot();
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    // Hand the bytes to the worker without a structured-clone copy. Only a
    // buffer the caller explicitly gives up (transfer) and that the view fully
    // covers is detached; otherwise one private copy is transferred instead
    // (new Uint8Array copies; Buffer#slice would share pooled memory).
    const owned =
      options.transfer &&
      bytes.buffer instanceof ArrayBuffer &&
      bytes.byteOffset === 0 &&
      bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : new Uint8Array(bytes).buffer;
    return await new Promise<PdfTextResult>((resolve, reject) => {
      worker = new Worker(join(process.cwd(), "scripts/pdf-text-worker.mjs"), {
        workerData: { bytes: owned, startPage, pageLimit },
        transferList: [owned],
        execArgv: [],
        env: {},
        stdout: true,
        stderr: true,
        resourceLimits: {
          maxOldGenerationSizeMb: 192,
          maxYoungGenerationSizeMb: 32,
        },
      });
      // Parser diagnostics can contain document content. Do not log them.
      worker.stdout.resume();
      worker.stderr.resume();
      timer = setTimeout(
        () =>
          reject(
            new PdfTextError(
              "PDF-Verarbeitung hat das Zeitlimit überschritten.",
              422,
            ),
          ),
        15_000,
      );
      worker.once(
        "message",
        (message: { ok: boolean; result: PdfTextResult; code: string }) => {
          if (message.ok) resolve(message.result);
          else
            reject(
              new PdfTextError(
                message.code === "password"
                  ? "Passwortgeschützte PDFs können nicht gelesen werden."
                  : message.code === "page"
                    ? "Die angeforderte Seite existiert nicht."
                    : message.code === "xfa"
                      ? "XFA-Formulare werden nicht unterstützt."
                      : "PDF-Inhalt konnte nicht gelesen werden.",
                message.code === "page" ? 400 : 422,
              ),
            );
        },
      );
      worker.once("error", () =>
        reject(new PdfTextError("PDF-Verarbeitung fehlgeschlagen.")),
      );
      worker.once("exit", () =>
        reject(new PdfTextError("PDF-Verarbeitung wurde abgebrochen.")),
      );
    });
  } finally {
    clearTimeout(timer);
    await worker?.terminate();
    release();
  }
}
