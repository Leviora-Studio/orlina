// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Serverseitige HTML→PDF-Erzeugung mit Chromium (playwright-core, Apache-2.0).
 *
 * Sicherheitsmodell: Gerendert werden ausschließlich serverseitig erzeugte
 * Templates mit escapten Nutzerdaten. Jede Anfrage außer eingebetteten
 * Bild-/Schrift-`data:`-URLs wird abgebrochen (kein Netzwerk, keine Dateien),
 * Seiten-JavaScript ist im Browserkontext abgeschaltet (auch in Kopf-/Fußzeilen,
 * die die Dokument-CSP nicht erben), und eine CSP verbietet Skripte im
 * Dokument. Die Warteschlange ist begrenzt (`PdfRendererBusy`). Chromium läuft als ein geteilter Prozess, Seiten werden pro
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
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import type { Browser } from "playwright-core";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from "pdf-lib";

export class PdfRendererUnavailable extends Error {
  constructor(cause: unknown) {
    super(`Chromium für die PDF-Erzeugung ist nicht verfügbar: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PdfRendererUnavailable";
  }
}

/** Zu viele gleichzeitige PDF-Aufträge: verständliche Meldung statt unbegrenzter Warteschlange. */
export class PdfRendererBusy extends Error {
  constructor() {
    super("Die PDF-Erzeugung ist gerade ausgelastet. Bitte in Kürze erneut versuchen.");
    this.name = "PdfRendererBusy";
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
/**
 * Warteschlange begrenzen: Aufträge über dieser Länge oder nach dieser Wartezeit
 * werden mit `PdfRendererBusy` abgewiesen statt unbegrenzt Speicher zu belegen.
 * Öffentliche (anonyme) Aufträge nutzen höchstens MAX_PARALLEL - 1 Plätze und eine
 * kürzere Schlange, damit interne Exporte und Hintergrundaufträge (Antragssiegel,
 * Belege) immer einen Platz behalten.
 */
const MAX_WAITING = 24;
const MAX_PUBLIC_WAITING = 8;
const QUEUE_TIMEOUT_MS = 60_000;

export type PdfPriority = "public" | "internal";
const priorityStore = new AsyncLocalStorage<PdfPriority>();
/** Führt `fn` mit öffentlicher Priorität aus (anonyme Statusseiten, Vorschau, Entwurfslink). */
export function withPublicPdfPriority<T>(fn: () => Promise<T>): Promise<T> {
  return priorityStore.run("public", fn);
}

/**
 * Öffentliche PDF-Route: erzeugt das PDF mit öffentlicher Priorität und antwortet bei
 * ausgelasteter Warteschlange mit 503 + Retry-After statt mit einem Serverfehler.
 */
export async function publicPdfResponse(fn: () => Promise<Response>, headers: Record<string, string> = {}): Promise<Response> {
  try {
    return await withPublicPdfPriority(fn);
  } catch (error) {
    if (!(error instanceof PdfRendererBusy)) throw error;
    return new Response(error.message, { status: 503, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "Retry-After": "30" } });
  }
}

let browserPromise: Promise<Browser> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let active = 0;
let activePublic = 0;
type Waiter = { priority: PdfPriority; resolve: () => void };
const waiting: Waiter[] = [];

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

function canStart(priority: PdfPriority) {
  return active < MAX_PARALLEL && (priority === "internal" || activePublic < MAX_PARALLEL - 1);
}

function start(priority: PdfPriority) {
  active++;
  if (priority === "public") activePublic++;
}

async function acquire(): Promise<PdfPriority> {
  const priority = priorityStore.getStore() ?? "internal";
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (canStart(priority) && !waiting.some((w) => w.priority === "internal" || priority === "public")) {
    start(priority);
    return priority;
  }
  const queued = priority === "public" ? waiting.filter((w) => w.priority === "public").length : waiting.length;
  if (queued >= (priority === "public" ? MAX_PUBLIC_WAITING : MAX_WAITING)) throw new PdfRendererBusy();
  await new Promise<void>((resolve, reject) => {
    const waiter: Waiter = { priority, resolve: () => { clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => {
      const index = waiting.indexOf(waiter);
      if (index >= 0) waiting.splice(index, 1);
      reject(new PdfRendererBusy());
    }, QUEUE_TIMEOUT_MS);
    timer.unref?.();
    waiting.push(waiter);
  });
  return priority;
}

/** Startet wartende Aufträge in Reihenfolge; interne dürfen öffentliche überholen, wenn deren Kontingent belegt ist. */
function dispatch() {
  for (let index = 0; index < waiting.length && active < MAX_PARALLEL; ) {
    const waiter = waiting[index];
    if (!canStart(waiter.priority)) { index++; continue; }
    waiting.splice(index, 1);
    start(waiter.priority);
    waiter.resolve();
  }
}

function release(priority: PdfPriority) {
  active--;
  if (priority === "public") activePublic--;
  dispatch();
  if (active === 0 && waiting.length === 0) {
    idleTimer = setTimeout(() => {
      const current = browserPromise;
      browserPromise = null;
      void current?.then((browser) => browser.close()).catch(() => undefined);
    }, IDLE_MS);
    idleTimer.unref?.();
  }
}

/** Nur eingebettete Bilder und Schriften laden; alles andere (auch data:text/html) abbrechen. */
const ALLOWED_DATA_URL = /^data:(?:image\/(?:png|jpeg|gif|webp|svg\+xml)|font\/[a-z0-9.+-]+)[;,]/i;

/** Gemeinsame Kontext-/Seiteneinrichtung: offline, ohne Seiten-JavaScript (Kopf-/Fußzeilen erben die Dokument-CSP nicht). */
async function openPage(browser: Browser) {
  const context = await browser.newContext({ offline: true, javaScriptEnabled: false, locale: "de-DE", timezoneId: "Europe/Berlin" });
  const page = await context.newPage();
  page.setDefaultTimeout(RENDER_TIMEOUT_MS);
  await page.route("**/*", (route) => (ALLOWED_DATA_URL.test(route.request().url()) ? route.continue() : route.abort()));
  return { context, page };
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

export type MeasuredPdfBox = {
  page: number;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
};

/** Präfix der Mess-Links; je Rendervorgang mit zufälliger Kennung, damit Inhalte keine Messpunkte vortäuschen können. */
const measureUriPrefix = () => `https://orlina-measure.invalid/${randomUUID()}/`;

/**
 * Extrahiert die von Chromium tatsächlich paginierten Rechtecke der
 * Mess-Links direkt aus dem generierten PDF (`/Annots` → `/Link` → `/Rect`).
 * Dadurch stimmen Seite und Position auch bei `.page-break`, `break-inside: avoid`
 * und mehrseitigen Tabellen exakt mit dem endgültigen PDF überein.
 */
function extractMeasuredBoxes(
  doc: PDFDocument,
  selectors: readonly string[],
  prefix: string,
  targetSize?: [number, number],
): Record<string, MeasuredPdfBox | null> {
  const boxes: Record<string, MeasuredPdfBox | null> = Object.fromEntries(selectors.map((s) => [s, null]));
  const pages = doc.getPages();
  for (let pageIndex = 0; pageIndex < pages.length; pageIndex++) {
    const page = pages[pageIndex];
    const annots = page.node.Annots();
    if (!annots) continue;
    const rawSize = page.getSize();
    const pageW = targetSize ? targetSize[0] : rawSize.width;
    const pageH = targetSize ? targetSize[1] : rawSize.height;
    if (pageW <= 0 || pageH <= 0) continue;

    for (const ref of annots.asArray()) {
      const dict = doc.context.lookupMaybe(ref, PDFDict);
      if (!dict) continue;
      if (dict.lookup(PDFName.of("Subtype")) !== PDFName.of("Link")) continue;
      const action = dict.lookupMaybe(PDFName.of("A"), PDFDict);
      const uriObj = action?.lookup(PDFName.of("URI"));
      const uri = uriObj instanceof PDFString || uriObj instanceof PDFHexString ? uriObj.decodeText() : null;
      if (!uri || !uri.startsWith(prefix)) continue;
      const index = Number(uri.slice(prefix.length));
      if (!Number.isInteger(index) || index < 0 || index >= selectors.length) continue;
      const rect = dict.lookupMaybe(PDFName.of("Rect"), PDFArray);
      if (!rect || rect.size() < 4) continue;
      const nums = [0, 1, 2, 3].map((i) => rect.lookupMaybe(i, PDFNumber)?.asNumber());
      if (nums.some((n) => typeof n !== "number" || !Number.isFinite(n))) continue;
      const [x1, y1, x2, y2] = nums as [number, number, number, number];
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      if (maxX <= minX || maxY <= minY) continue;
      const xRatio = Math.max(0, Math.min(1, minX / pageW));
      const yRatio = Math.max(0, Math.min(1, (pageH - maxY) / pageH));
      const wRatio = Math.max(0.01, Math.min(1 - xRatio, (maxX - minX) / pageW));
      const hRatio = Math.max(0.01, Math.min(1 - yRatio, (maxY - minY) / pageH));
      boxes[selectors[index]] = { page: pageIndex, xRatio, yRatio, wRatio, hRatio };
    }
  }
  return boxes;
}

/**
 * Rendert ein HTML-Dokument zu PDF-Bytes und vermisst angegebene DOM-Elemente
 * in normierten Seitenkoordinaten (0..1 von oben links). Gedacht für
 * serverseitig nachzutragende AcroForm-Felder (z. B. zweites Ort-/Datumsfeld)
 * sowie einheitliche Signaturbereiche.
 */
export async function renderPdfWithBoxes(
  html: string,
  selectors: readonly string[],
  options: RenderOptions = {},
): Promise<{ pdf: Uint8Array; boxes: Record<string, MeasuredPdfBox | null> }> {
  const priority = await acquire();
  try {
    const browser = await getBrowser();
    const { context, page } = await openPage(browser);
    try {
      const margin = options.margin ?? { top: 20, right: 18, bottom: 20, left: 18 };
      const [shortSide, longSide] = (options.format ?? "A4") === "A3" ? [297, 420] : [210, 297];
      const [width, height] = options.landscape ? [longSide, shortSide] : [shortSide, longSide];
      await page.setContent(html, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));

      const headerFooter = !!(options.headerTemplate || options.footerTemplate);
      const pdfOptions = {
        width: `${width}mm`,
        height: `${height}mm`,
        printBackground: true,
        preferCSSPageSize: options.preferCSSPageSize ?? false,
        displayHeaderFooter: headerFooter,
        headerTemplate: options.headerTemplate ?? "<span></span>",
        footerTemplate: options.footerTemplate ?? "<span></span>",
        margin: { top: `${margin.top}mm`, right: `${margin.right}mm`, bottom: `${margin.bottom}mm`, left: `${margin.left}mm` },
        outline: false,
      };

      // 1. Sauberes, unverändertes Ziel-PDF (tagged, ohne Mess-Marker).
      const bytes = await page.pdf({ ...pdfOptions, tagged: true });
      const pt = (mm: number) => Math.round((mm * 72 / 25.4) * 100) / 100;
      const exactSize: [number, number] | undefined = options.preferCSSPageSize ? undefined : [pt(width), pt(height)];
      const pdf = await withMetadata(new Uint8Array(bytes), options.metadata, exactSize);

      if (!selectors.length) return { pdf, boxes: {} };

      // 2. Layout-neutrale Link-Marker (position: absolute; inset: 0) injizieren
      // und die tatsächlich paginierten PDF-Rechtecke direkt aus Chromium lesen.
      const prefix = measureUriPrefix();
      await page.evaluate(
        ({ list, prefix }: { list: readonly string[]; prefix: string }) => {
          list.forEach((selector, index) => {
            const el = document.querySelector<HTMLElement>(selector);
            if (!el) return;
            if (getComputedStyle(el).position === "static") el.style.position = "relative";
            const anchor = document.createElement("a");
            anchor.href = `${prefix}${index}`;
            anchor.textContent = "\u00A0";
            anchor.style.cssText =
              "position:absolute;inset:0;display:block;width:100%;height:100%;margin:0;padding:0;border:0;box-sizing:border-box;text-decoration:none;color:transparent;font-size:1px;line-height:1;overflow:hidden;";
            el.appendChild(anchor);
          });
        },
        { list: selectors, prefix },
      );

      const measureBytes = await page.pdf({ ...pdfOptions, tagged: false });
      const measureDoc = await PDFDocument.load(measureBytes, { updateMetadata: false });
      const boxes = extractMeasuredBoxes(measureDoc, selectors, prefix, exactSize);
      return { pdf, boxes };
    } finally {
      await context.close().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof PdfRendererUnavailable) throw error;
    if (error instanceof Error && /Target (page, context or browser )?closed|Browser has been closed|has been disconnected/i.test(error.message)) {
      browserPromise = null;
    }
    throw error;
  } finally {
    release(priority);
  }
}

/** Rendert ein vollständiges HTML-Dokument zu PDF-Bytes. */
export async function renderPdf(html: string, options: RenderOptions = {}): Promise<Uint8Array> {
  const priority = await acquire();
  try {
    const browser = await getBrowser();
    const { context, page } = await openPage(browser);
    try {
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
    release(priority);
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
