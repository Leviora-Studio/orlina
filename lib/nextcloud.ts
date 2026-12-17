// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { lookup as dnsLookup } from "node:dns";
import { Agent as HttpAgent } from "node:http";
import { Agent as HttpsAgent } from "node:https";
import { addAbortSignal, type Readable } from "node:stream";
import {
  createClient,
  getPatcher,
  type WebDAVClient,
} from "webdav";
import { fetch as nodeFetch } from "@buttercup/fetch";
import { attachmentArchiveLayout, archiveConflictName, sanitizeSegment, type AttachmentFolder } from "@/lib/attachment-organization";
import { absPath } from "@/lib/attachments";
import { isSafeExternalUrl, isPublicHost } from "@/lib/url-guard";
import { invalidNextcloudFolder, isAllowedNextcloudUrl } from "@/lib/nextcloud-config";
import { createSlotLimiter } from "@/lib/concurrency";
import { rateLimit } from "@/lib/rate-limit";

export interface NcCredentials {
  url: string;
  username: string;
  password: string;
}

/** Schnelle Vorab-Prüfung der konfigurierten URL (Schema + Literal-Host + TLS). */
function assertSafeNcUrl(rawUrl: string): void {
  // Zugangsdaten gehen per Basic-Auth an diese URL → nur öffentliche https-Ziele
  // ohne eingebettete Zugangsdaten, Query oder Fragment (auch für Altbestände).
  if (!isAllowedNextcloudUrl(rawUrl)) {
    throw new Error(
      "Nextcloud-URL ist nicht erlaubt (nur öffentliche https-Hosts ohne Zugangsdaten, Parameter oder Anker).",
    );
  }
}

// Zeitgrenzen: Ein hängender oder absichtlich bremsender Server darf weder
// Anfragen noch die dabei gehaltene Datenbankverbindung unbegrenzt binden.
const REQUEST_TIMEOUT_MS = 120_000;
const TEST_DEADLINE_MS = 30_000;
const ARCHIVE_DEADLINE_MS = 10 * 60_000;
/**
 * Buffered response bodies (PROPFIND multistatus, error bodies) stay small; a hostile server must not
 * fill the heap. Streamed downloads (content comparison) stop at the expected length themselves.
 */
export const MAX_WEBDAV_RESPONSE_BYTES = 1024 * 1024;

/** Active connection of a WebDAV run: overall deadline plus the configured collection every request must stay in. */
type Connection = { signal: AbortSignal; origin: string; basePath: string };
const activeConnection = new AsyncLocalStorage<Connection>();

function withConnection<T>(rawUrl: string, ms: number, run: () => Promise<T>): Promise<T> {
  const base = new URL(rawUrl);
  return activeConnection.run({ signal: AbortSignal.timeout(ms), origin: base.origin, basePath: base.pathname.replace(/\/+$/, "") }, run);
}

/**
 * The request URL (as fetch will normalize it: dot segments, backslashes, case of scheme/host) must stay
 * on the configured origin and beneath the configured WebDAV path, whatever names the paths contain.
 */
export function withinWebdavBase(url: string, origin: string, basePath: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.origin === origin && !parsed.username && !parsed.password &&
    (parsed.pathname === basePath || parsed.pathname.startsWith(basePath + "/"));
}

/**
 * SSRF-Kern-Schutz (Hostnamen): ein DNS-Lookup, der die aufgelöste IP prüft UND
 * die Verbindung exakt darauf pinnt → schützt gegen DNS-Rebinding (TOCTOU).
 * Greift NUR bei Hostnamen; IP-Literale und Redirects deckt der Redirect-Guard
 * (installRedirectGuard) ab.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
function guardedLookup(hostname: string, options: any, cb: any): void {
  dnsLookup(hostname, options, (err: any, address: any, family: any) => {
    if (err) return cb(err, address, family);
    const list = Array.isArray(address) ? address : [{ address, family }];
    for (const a of list) {
      if (!isPublicHost(a.address)) {
        return cb(new Error(`SSRF-Schutz: ${a.address} ist intern/privat.`));
      }
    }
    cb(null, address, family);
  });
}
const guardedHttpAgent = new HttpAgent({ lookup: guardedLookup } as any);
const guardedHttpsAgent = new HttpsAgent({ lookup: guardedLookup } as any);

/**
 * Redirect-Schutz: Der DNS-`lookup`-Guard oben greift NUR bei Hostnamen — bei
 * IP-Literalen (z.B. http://127.0.0.1/) ruft Node keinen DNS-Lookup auf, der
 * Guard liefe ins Leere. node-fetch (vom webdav-Client genutzt) würde 3xx-Ziele
 * sonst automatisch über denselben Agent weiterverfolgen → ein externer Host
 * könnte per Redirect auf eine interne IP zeigen (SSRF). Deshalb: webdav-fetch
 * global so patchen, dass (a) jede Ziel-URL erneut geprüft wird und (b) jeder
 * Redirect HART fehlschlägt (redirect:"error" → kein zweiter Request).
 */
let redirectGuardInstalled = false;
function installRedirectGuard(): void {
  if (redirectGuardInstalled) return;
  redirectGuardInstalled = true;
  getPatcher().patch("fetch", ((url: unknown, opts: any) => {
    // Only inside testConnection/uploadAntragArchive, and only beneath the configured collection:
    // names (folder, card title, file names) cannot move a request elsewhere on the server.
    const connection = activeConnection.getStore();
    if (typeof url !== "string" || !connection || !isSafeExternalUrl(url) || !url.toLowerCase().startsWith("https://") ||
        !withinWebdavBase(url, connection.origin, connection.basePath)) {
      return Promise.reject(new Error("SSRF-Schutz: Ziel-URL nicht erlaubt."));
    }
    // Jede WebDAV-Anfrage (auch die intern ohne Signal gestellten wie beim
    // rekursiven Anlegen) erhält eine Zeitgrenze und die Gesamtfrist des Laufs.
    const signals: AbortSignal[] = [AbortSignal.timeout(REQUEST_TIMEOUT_MS), connection.signal];
    if (opts?.signal) signals.push(opts.signal);
    // No transparent decompression (a small gzip/brotli body can expand without limit) and a hard cap
    // for buffered bodies; without Accept-Encoding a compliant server answers uncompressed.
    return nodeFetch(url, { ...opts, redirect: "error", compress: false, size: MAX_WEBDAV_RESPONSE_BYTES, signal: AbortSignal.any(signals) });
  }) as any);
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function client(creds: NcCredentials): WebDAVClient {
  installRedirectGuard();
  return createClient(creds.url, {
    username: creds.username,
    password: creds.password,
    httpAgent: guardedHttpAgent,
    httpsAgent: guardedHttpsAgent,
  });
}

export { sanitizeSegment } from "@/lib/attachment-organization";

function normalizeBase(folder: string): string {
  // Defense in depth for connections saved before the save-time check existed.
  if (invalidNextcloudFolder(folder)) throw new Error("Ungültiger Nextcloud-Zielordner.");
  let f = folder.trim();
  if (!f.startsWith("/")) f = "/" + f;
  if (f.endsWith("/")) f = f.slice(0, -1);
  return f;
}

async function ensureDir(c: WebDAVClient, path: string): Promise<void> {
  if (!(await c.exists(path))) {
    await c.createDirectory(path, { recursive: true });
  }
}

/** Compare a partial-upload retry without buffering an untrusted remote file. */
async function sameRemoteContent(c: WebDAVClient, path: string, expected: Buffer): Promise<boolean> {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
  const remote = addAbortSignal(signal, c.createReadStream(path, { signal }) as Readable);
  try {
    let offset = 0;
    for await (const chunk of remote) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (!expected.subarray(offset, offset + bytes.length).equals(bytes)) return false;
      offset += bytes.length;
    }
    return offset === expected.length;
  } finally {
    controller.abort();
    remote.destroy();
  }
}

/** Verbindung testen (Verzeichnisinhalt des Zielordners lesen). */
/** Verbindungstests halten bis zu 30 s eine ausgehende Verbindung: höchstens drei gleichzeitig. */
const connectionTestSlots = createSlotLimiter({ global: 3 });

/**
 * Prüft die Verbindung. `testerId` begrenzt Tests je Person (5 je Minute), damit ein
 * Konto keine Kette langsamer ausgehender Verbindungen auslösen kann.
 */
export async function testConnection(
  creds: NcCredentials,
  targetFolder: string,
  testerId?: number,
): Promise<{ ok: boolean; error?: string }> {
  if (testerId != null && !rateLimit(`nextcloud-test:${testerId}`, 5, 60_000)) return { ok: false, error: "rate-limited" };
  const release = connectionTestSlots.tryAcquire();
  if (!release) return { ok: false, error: "busy" };
  try {
    assertSafeNcUrl(creds.url);
    const c = client(creds);
    const base = normalizeBase(targetFolder);
    // Existenz des Wurzelpfads prüfen (legt Zielordner ggf. an).
    await withConnection(creds.url, TEST_DEADLINE_MS, () => ensureDir(c, base));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  } finally {
    release();
  }
}

/** Alle Dateien eines Antrags in einen Unterordner des Zielordners hochladen. */
export async function uploadAntragArchive(opts: {
  creds: NcCredentials;
  targetFolder: string;
  subfolder: string;
  folders: AttachmentFolder[];
  files: { id: number; relPath: string; filename: string; folderId: number | null }[];
  /** Optional integrity check on the read bytes before upload (e.g. sealed portal PDFs). */
  verifyFile?: (id: number, bytes: Buffer) => Promise<boolean>;
}): Promise<string> {
  assertSafeNcUrl(opts.creds.url);
  return withConnection(opts.creds.url, ARCHIVE_DEADLINE_MS, () => uploadWithinDeadline(opts));
}

async function uploadWithinDeadline(opts: Parameters<typeof uploadAntragArchive>[0]): Promise<string> {
  const c = client(opts.creds);
  const base = normalizeBase(opts.targetFolder);
  await ensureDir(c, base);
  const folder = `${base}/${sanitizeSegment(opts.subfolder)}`;
  await ensureDir(c, folder);

  const layout = attachmentArchiveLayout(opts.folders, opts.files);
  const reserved = new Set([...layout.directories, ...layout.files.map(file => file.name)].map(name => name.toLocaleLowerCase("en-US")));
  for (const directory of layout.directories) {
    await ensureDir(c, `${folder}/${directory}`);
  }
  for (const f of layout.files) {
    const buf = await readFile(absPath(f.attachment.relPath));
    if (opts.verifyFile && !(await opts.verifyFile(f.attachment.id, buf))) {
      throw new Error("Die Prüfsumme eines Antragsdokuments stimmt nicht überein.");
    }
    const slash = f.name.lastIndexOf("/");
    const directory = f.name.slice(0, slash + 1);
    const filename = f.name.slice(slash + 1);
    // Conditional PUT protects existing archives, including legacy folder names.
    // Preserve different bytes beside the original and reuse identical retries.
    let saved = false;
    for (let sequence = 0; sequence <= 1000; sequence++) {
      const name = sequence === 0 ? f.name : `${directory}${archiveConflictName(filename, sequence)}`;
      const key = name.toLocaleLowerCase("en-US");
      // A fallback must not occupy another attachment's planned or selected path.
      if (sequence > 0 && reserved.has(key)) continue;
      const path = `${folder}/${name}`;
      if (await c.putFileContents(path, buf, { overwrite: false }) || await sameRemoteContent(c, path, buf)) {
        reserved.add(key);
        saved = true;
        break;
      }
    }
    if (!saved) throw new Error("Kein freier Archivdateiname gefunden. Es wurde nichts überschrieben.");
  }
  return folder;
}
