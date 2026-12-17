// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { spawn, type ChildProcess } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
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
/** Hard wall-clock limit per extraction subprocess. */
const WORKER_TIMEOUT_MS = 15_000;
/** Resident memory cap (VmRSS) for the isolated extraction child process (covers native ArrayBuffer decompression). */
export const PDF_TEXT_MAX_RSS_BYTES = 256 * 1024 * 1024;
const RSS_POLL_INTERVAL_MS = 50;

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

let cachedPdfjsDir: string | null | undefined;
function resolvePdfjsDir(): string | null {
  if (cachedPdfjsDir !== undefined) return cachedPdfjsDir;
  try {
    const req = createRequire(join(process.cwd(), "package.json"));
    cachedPdfjsDir = dirname(req.resolve("pdfjs-dist/package.json"));
  } catch {
    cachedPdfjsDir = join(process.cwd(), "node_modules/pdfjs-dist");
  }
  return cachedPdfjsDir;
}

/** Parse VmRSS (in bytes) from Linux /proc/<pid>/status, or null if unavailable. */
export function parseVmRssBytes(statusText: string): number | null {
  const match = /^VmRSS:\s+(\d+)\s+kB$/m.exec(statusText);
  if (!match) return null;
  const kb = Number(match[1]);
  return Number.isFinite(kb) ? kb * 1024 : null;
}

async function readChildRssBytes(pid: number): Promise<number | null> {
  try {
    const status = await readFile(`/proc/${pid}/status`, "utf8");
    return parseVmRssBytes(status);
  } catch {
    return null;
  }
}

function buildWorkerArgs(workerPath: string, startPage: number, pageLimit: number): string[] {
  const args = ["--max-old-space-size=192"];
  const pdfjsDir = resolvePdfjsDir();
  if (process.allowedNodeEnvironmentFlags.has("--permission") && pdfjsDir) {
    args.push(
      "--permission",
      `--allow-fs-read=${workerPath}`,
      `--allow-fs-read=${pdfjsDir}`,
    );
  } else if (process.allowedNodeEnvironmentFlags.has("--experimental-permission") && pdfjsDir) {
    args.push(
      "--experimental-permission",
      `--allow-fs-read=${workerPath}`,
      `--allow-fs-read=${pdfjsDir}`,
    );
  }
  args.push(workerPath, String(startPage), String(pageLimit));
  return args;
}

/**
 * Isolate untrusted PDF parsing in a short-lived subprocess with an empty
 * environment, Node permission sandbox, 15 s timeout and VmRSS memory watchdog
 * so native ArrayBuffer decompression bombs cannot OOM-kill the main server.
 */
export async function extractPdfText(
  bytes: Uint8Array,
  startPage = 1,
  pageLimit = 10,
  options: { slotHeld?: boolean; transfer?: boolean; maxRssBytes?: number; timeoutMs?: number } = {},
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
  const workerPath = join(process.cwd(), "scripts/pdf-text-worker.mjs");
  const maxRssBytes = options.maxRssBytes ?? PDF_TEXT_MAX_RSS_BYTES;
  const timeoutMs = options.timeoutMs ?? WORKER_TIMEOUT_MS;
  let child: ChildProcess | undefined;
  let timer: NodeJS.Timeout | undefined;
  let rssTimer: NodeJS.Timeout | undefined;
  let pollingRss = false;

  const killChild = () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    }
  };

  try {
    return await new Promise<PdfTextResult>((resolve, reject) => {
      let settled = false;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

      const spawned = spawn(
        process.execPath,
        buildWorkerArgs(workerPath, startPage, pageLimit),
        {
          env: {} as NodeJS.ProcessEnv,
          stdio: ["pipe", "pipe", "pipe", "ipc"],
        },
      );
      child = spawned;

      // Parser diagnostics can contain document content. Drain without logging.
      spawned.stdout?.resume();
      spawned.stderr?.resume();
      spawned.stdin?.on("error", () => {
        // Child may exit before consuming all bytes; exit/message handlers report the result.
      });

      timer = setTimeout(() => {
        killChild();
        done(() =>
          reject(
            new PdfTextError(
              "PDF-Verarbeitung hat das Zeitlimit überschritten.",
              422,
            ),
          ),
        );
      }, timeoutMs);
      timer.unref?.();

      const pid = spawned.pid;
      if (pid && process.platform === "linux") {
        rssTimer = setInterval(() => {
          if (settled || pollingRss) return;
          pollingRss = true;
          void readChildRssBytes(pid)
            .then((rss) => {
              if (settled) return;
              if (rss != null && rss > maxRssBytes) {
                killChild();
                done(() =>
                  reject(
                    new PdfTextError(
                      "PDF-Verarbeitung hat das Speicherlimit überschritten.",
                      422,
                    ),
                  ),
                );
              }
            })
            .finally(() => {
              pollingRss = false;
            });
        }, RSS_POLL_INTERVAL_MS);
        rssTimer.unref?.();
      }

      spawned.once(
        "message",
        (message: { ok: boolean; result?: PdfTextResult; code?: string }) => {
          done(() => {
            if (message?.ok && message.result) resolve(message.result);
            else
              reject(
                new PdfTextError(
                  message?.code === "password"
                    ? "Passwortgeschützte PDFs können nicht gelesen werden."
                    : message?.code === "page"
                      ? "Die angeforderte Seite existiert nicht."
                      : message?.code === "xfa"
                        ? "XFA-Formulare werden nicht unterstützt."
                        : message?.code === "too_large"
                          ? "PDF größer als 25 MiB."
                          : "PDF-Inhalt konnte nicht gelesen werden.",
                  message?.code === "page"
                    ? 400
                    : message?.code === "too_large"
                      ? 413
                      : 422,
                ),
              );
          });
        },
      );
      spawned.once("error", () =>
        done(() => reject(new PdfTextError("PDF-Verarbeitung fehlgeschlagen.", 422))),
      );
      spawned.once("exit", () =>
        done(() => reject(new PdfTextError("PDF-Verarbeitung wurde abgebrochen.", 422))),
      );

      spawned.stdin?.end(bytes);
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (rssTimer) clearInterval(rssTimer);
    killChild();
    release();
  }
}
