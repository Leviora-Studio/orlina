// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Serverseitige HTML→PDF-Erzeugung mit Chromium (playwright-core, Apache-2.0).
 *
 * Sicherheitsmodell: Gerendert werden ausschließlich serverseitig erzeugte
 * Templates mit escapten Nutzerdaten. Jede Anfrage außer `data:`-URLs wird
 * abgebrochen (kein Netzwerk, keine Dateien), eine CSP verbietet Skripte im
 * Dokument. Chromium läuft als ein geteilter Prozess, Seiten werden pro
 * Dokument isoliert erzeugt und sofort geschlossen. Nach einer Leerlaufzeit
 * wird der Browser beendet.
 *
 * Konfiguration:
 * - PDF_CHROMIUM_PATH: Pfad zu einer Chromium-/Chrome-Binärdatei (Docker:
 *   /usr/bin/chromium). Ohne Angabe nutzt playwright-core seinen Cache.
 * - PDF_CHROMIUM_IDLE_MS: Leerlaufzeit bis zum Beenden (Standard 60 s).
 * - PDF_RENDERER=legacy: immer die pdf-lib-Generatoren verwenden.
 * - PDF_CHROMIUM_NO_SANDBOX=1: Chromium ohne Namespace-Sandbox starten, wenn
 *   der Container keine User-Namespaces erlaubt. Vertretbar, weil nur eigene,
 *   skript- und netzwerkfreie Templates gerendert werden.
 * Ist Chromium nicht verfügbar, wirft `renderPdf` einen
 * `PdfRendererUnavailable`-Fehler; die Aufrufer fallen dann auf die
 * bisherigen pdf-lib-Generatoren zurück.
 */
import type { Browser } from "playwright-core";
import { PDFDocument } from "pdf-lib";

export class PdfRendererUnavailable extends Error {
  constructor(cause: unknown) {
    super(`Chromium für die PDF-Erzeugung ist nicht verfügbar: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PdfRendererUnavailable";
  }
}

export type PdfFormat = "A4" | "A3";

export type RenderOptions = {
  format?: PdfFormat;
  landscape?: boolean;
  /** Seitenränder in Millimetern. Kopf- und Fußzeile liegen innerhalb. */
  margin?: { top: number; right: number; bottom: number; left: number };
  headerTemplate?: string;
  footerTemplate?: string;
  /** Seitengröße aus CSS (@page) statt `format` übernehmen. */
  preferCSSPageSize?: boolean;
  metadata?: { title?: string; author?: string; subject?: string };
};

// Leerlaufzeit bis zum Beenden des Browsers; unter dem Node-Test-Runner kurz,
// damit Testprozesse nicht auf den Timer warten.
const IDLE_MS = Number(process.env.PDF_CHROMIUM_IDLE_MS) || (process.env.NODE_TEST_CONTEXT ? 300 : 60_000);
const MAX_PARALLEL = 2;
const RENDER_TIMEOUT_MS = 60_000;

let browserPromise: Promise<Browser> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let active = 0;
const waiting: (() => void)[] = [];

async function launch(): Promise<Browser> {
  try {
    const { chromium } = await import("playwright-core");
    const browser = await chromium.launch({
      headless: true,
      executablePath: process.env.PDF_CHROMIUM_PATH || undefined,
      args: [
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--disable-extensions",
        "--no-first-run",
        "--font-render-hinting=none",
        ...(process.env.PDF_CHROMIUM_NO_SANDBOX === "1" ? ["--no-sandbox"] : []),
      ],
    });
    browser.on("disconnected", () => {
      browserPromise = null;
    });
    return browser;
  } catch (error) {
    browserPromise = null;
    throw new PdfRendererUnavailable(error);
  }
}

function getBrowser(): Promise<Browser> {
  if (!browserPromise) browserPromise = launch();
  return browserPromise;
}

async function acquire() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (active >= MAX_PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
}

function release() {
  active--;
  waiting.shift()?.();
  if (active === 0 && waiting.length === 0) {
    idleTimer = setTimeout(() => {
      const current = browserPromise;
      browserPromise = null;
      void current?.then((browser) => browser.close()).catch(() => undefined);
    }, IDLE_MS);
    idleTimer.unref?.();
  }
}

/** Setzt die Dokument-Metadaten, die Chromium selbst nicht schreibt. */
async function withMetadata(bytes: Uint8Array, metadata: RenderOptions["metadata"], exactSize?: [number, number]): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  // Chromium quantisiert Seitengrößen (A4 → 595,92 pt); auf exakte ISO-Maße
  // setzen. Der Unterschied (< 1 pt) liegt vollständig im Seitenrand.
  if (exactSize) for (const page of doc.getPages()) page.setSize(exactSize[0], exactSize[1]);
  if (metadata?.title) doc.setTitle(metadata.title);
  doc.setAuthor(metadata?.author || "Orlina");
  if (metadata?.subject) doc.setSubject(metadata.subject);
  doc.setCreator("Orlina");
  doc.setProducer("Orlina");
  doc.setLanguage("de-DE");
  return doc.save();
}

/** Rendert ein vollständiges HTML-Dokument zu PDF-Bytes. */
export async function renderPdf(html: string, options: RenderOptions = {}): Promise<Uint8Array> {
  await acquire();
  try {
    const browser = await getBrowser();
    const context = await browser.newContext({ offline: true, locale: "de-DE", timezoneId: "Europe/Berlin" });
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(RENDER_TIMEOUT_MS);
      await page.route("**/*", (route) => (route.request().url().startsWith("data:") ? route.continue() : route.abort()));
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      const margin = options.margin ?? { top: 20, right: 18, bottom: 20, left: 18 };
      const headerFooter = !!(options.headerTemplate || options.footerTemplate);
      // Exakte ISO-Maße statt Chromiums gerundeter Formatgrößen.
      const [shortSide, longSide] = (options.format ?? "A4") === "A3" ? [297, 420] : [210, 297];
      const [width, height] = options.landscape ? [longSide, shortSide] : [shortSide, longSide];
      const bytes = await page.pdf({
        width: `${width}mm`,
        height: `${height}mm`,
        printBackground: true,
        preferCSSPageSize: options.preferCSSPageSize ?? false,
        displayHeaderFooter: headerFooter,
        headerTemplate: options.headerTemplate ?? "<span></span>",
        footerTemplate: options.footerTemplate ?? "<span></span>",
        margin: { top: `${margin.top}mm`, right: `${margin.right}mm`, bottom: `${margin.bottom}mm`, left: `${margin.left}mm` },
        tagged: true,
        outline: false,
      });
      const pt = (mm: number) => Math.round((mm * 72 / 25.4) * 100) / 100;
      return await withMetadata(new Uint8Array(bytes), options.metadata, options.preferCSSPageSize ? undefined : [pt(width), pt(height)]);
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof PdfRendererUnavailable) throw error;
    // Abgestürzter Browser: beim nächsten Aufruf neu starten.
    if (error instanceof Error && /Target (page, context or browser )?closed|Browser has been closed|has been disconnected/i.test(error.message)) {
      browserPromise = null;
    }
    throw error;
  } finally {
    release();
  }
}

/**
 * Führt `primary` (Chromium) aus und fällt bei fehlendem Chromium auf den
 * bisherigen pdf-lib-Generator zurück. Inhaltliche Fehler werden nicht
 * verschluckt.
 */
export async function withPdfFallback<T>(primary: () => Promise<T>, fallback: () => Promise<T>, label: string): Promise<T> {
  if (process.env.PDF_RENDERER === "legacy") return fallback();
  try {
    return await primary();
  } catch (error) {
    if (!(error instanceof PdfRendererUnavailable)) throw error;
    console.warn(`[pdf] ${label}: ${error.message} — verwende pdf-lib-Fallback.`);
    return fallback();
  }
}
