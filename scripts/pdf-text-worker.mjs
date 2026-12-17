// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Subprocess worker for untrusted PDF text extraction.
// Receives raw PDF bytes on stdin, returns the extracted result via IPC,
// and runs with an empty environment and Node's permission model (read-only
// access to this script and pdfjs-dist, no native addons, no fs writes).

import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const MAX_INPUT_BYTES = 25 * 1024 * 1024;

// Input is bytes only. Never load URLs, run PDF actions, or render a document.
globalThis.fetch = async () => {
  throw new Error("Network access disabled");
};

// Minimal geometry stubs so pdfjs-dist initializes without loading the optional
// native @napi-rs/canvas addon (we never render canvases, only extract text/forms).
if (typeof globalThis.DOMMatrix === "undefined") {
  class MinimalDOMMatrix {
    constructor(init = [1, 0, 0, 1, 0, 0]) {
      const m = Array.isArray(init) && init.length >= 6 ? init : [1, 0, 0, 1, 0, 0];
      [this.a, this.b, this.c, this.d, this.e, this.f] = m;
    }
    get is2D() {
      return true;
    }
    multiply(other) {
      return new MinimalDOMMatrix([
        this.a * other.a + this.c * other.b,
        this.b * other.a + this.d * other.b,
        this.a * other.c + this.c * other.d,
        this.b * other.c + this.d * other.d,
        this.a * other.e + this.c * other.f + this.e,
        this.b * other.e + this.d * other.f + this.f,
      ]);
    }
    translate(tx = 0, ty = 0) {
      return this.multiply(new MinimalDOMMatrix([1, 0, 0, 1, tx, ty]));
    }
    scale(sx = 1, sy = sx) {
      return this.multiply(new MinimalDOMMatrix([sx, 0, 0, sy, 0, 0]));
    }
  }
  globalThis.DOMMatrix = MinimalDOMMatrix;
}
if (typeof globalThis.ImageData === "undefined") {
  globalThis.ImageData = class MinimalImageData {};
}
if (typeof globalThis.Path2D === "undefined") {
  globalThis.Path2D = class MinimalPath2D {};
}

function send(message) {
  return new Promise((resolve) => {
    if (typeof process.send !== "function") {
      resolve();
      return;
    }
    process.send(message, undefined, undefined, () => resolve());
  });
}

async function readStdin(maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw Object.assign(new Error(), { code: "too_large" });
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

const startPage = Number(process.argv[2]);
const pageLimit = Number(process.argv[3]);

const require = createRequire(import.meta.url);
const assets = dirname(require.resolve("pdfjs-dist/package.json"));
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");

let task;
try {
  if (
    !Number.isInteger(startPage) ||
    startPage < 1 ||
    !Number.isInteger(pageLimit) ||
    pageLimit < 1 ||
    pageLimit > 20
  ) {
    throw Object.assign(new Error(), { code: "page" });
  }
  const input = await readStdin(MAX_INPUT_BYTES);
  task = getDocument({
    data: new Uint8Array(input.buffer, input.byteOffset, input.byteLength),
    verbosity: 0,
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWorkerFetch: false,
    useWasm: false,
    stopAtErrors: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    cMapUrl: join(assets, "cmaps/"),
    cMapPacked: true,
    standardFontDataUrl: join(assets, "standard_fonts/"),
  });
  const pdf = await task.promise;
  if (pdf.isPureXfa) throw Object.assign(new Error(), { code: "xfa" });
  if (startPage > pdf.numPages)
    throw Object.assign(new Error(), { code: "page" });
  const end = Math.min(pdf.numPages, startPage + pageLimit - 1);
  let remaining = 200_000;
  let truncated = false;
  const bounded = (value) => {
    const text = String(value ?? "").replace(/\u0000/g, "");
    const result = text.slice(0, remaining);
    remaining -= result.length;
    if (result.length < text.length) truncated = true;
    return result;
  };
  const pages = [];
  for (let pageNumber = startPage; pageNumber <= end; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const stream = page.streamTextContent().getReader();
    let text = "";
    try {
      while (true) {
        const chunk = await stream.read();
        if (chunk.done) break;
        for (const item of chunk.value.items) {
          if (!("str" in item)) continue;
          text += bounded(item.str + (item.hasEOL ? "\n" : " "));
        }
        if (remaining === 0) {
          truncated = true;
          await stream.cancel();
          break;
        }
      }
    } finally {
      stream.releaseLock();
    }
    const formFields = [];
    const seen = new Set();
    for (const field of await page.getAnnotations({ intent: "any" })) {
      if (
        !field.fieldName ||
        !["Tx", "Btn", "Ch"].includes(field.fieldType) ||
        field.pushButton
      )
        continue;
      if (seen.has(field.fieldName)) continue;
      seen.add(field.fieldName);
      if (remaining === 0 || formFields.length >= 500) {
        truncated = true;
        break;
      }
      const raw = field.fieldValue;
      const value = Array.isArray(raw)
        ? raw.map(String).join(", ")
        : String(raw ?? "");
      formFields.push({
        name: bounded(field.fieldName),
        type:
          field.fieldType === "Tx"
            ? "text"
            : field.fieldType === "Ch"
              ? "choice"
              : field.radioButton
                ? "radio"
                : "checkbox",
        value: bounded(value),
      });
    }
    pages.push({
      page: pageNumber,
      text: text.trim(),
      formFields,
      hasText: !!text.trim() || formFields.some((field) => !!field.value),
    });
    page.cleanup();
    if (remaining === 0) break;
  }
  const lastPage = pages.at(-1).page;
  const nextPage = lastPage < pdf.numPages ? lastPage + 1 : null;
  await send({
    ok: true,
    result: {
      totalPages: pdf.numPages,
      pages,
      nextPage,
      truncated,
      text: pages
        .map((page) =>
          [
            `--- Seite ${page.page} ---`,
            page.text,
            ...page.formFields.map((field) => `${field.name}: ${field.value}`),
          ]
            .filter(Boolean)
            .join("\n"),
        )
        .join("\n\n"),
      warnings: [
        ...(pages.some((page) => !page.hasText)
          ? [
              "Mindestens eine Seite enthält keinen extrahierbaren Text. Gescannte Inhalte benötigen OCR; Orlina führt keine OCR aus.",
            ]
          : []),
        ...(truncated
          ? [
              "Die Text- oder Formularfeldgrenze wurde erreicht; das Ergebnis ist unvollständig.",
            ]
          : []),
      ],
    },
  });
} catch (error) {
  await send({
    ok: false,
    code:
      error?.name === "PasswordException"
        ? "password"
        : error?.code === "page"
          ? "page"
          : error?.code === "xfa"
            ? "xfa"
            : error?.code === "too_large"
              ? "too_large"
              : "invalid",
  });
} finally {
  await task?.destroy().catch(() => {});
  process.exit(0);
}
