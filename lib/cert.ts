// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Worker } from "node:worker_threads";
import forge from "node-forge";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { sanitizeSingleLine } from "@/lib/text";

export class CertError extends Error {
  constructor(message: string, readonly busy = false) {
    super(message);
    this.name = "CertError";
  }
}

export type CertInfo = {
  subjectCN: string | null;
  issuerCN: string | null;
  notBefore: Date;
  notAfter: Date;
};

function cn(
  attrs: forge.pki.CertificateField[] | undefined,
): string | null {
  const f = attrs?.find((a) => a.shortName === "CN" || a.name === "commonName");
  // Steuerzeichen (auch NUL, das PostgreSQL ablehnt) gelangen nicht in Anzeige und Datenbank.
  return typeof f?.value === "string" ? sanitizeSingleLine(f.value).slice(0, 500) || null : null;
}

/**
 * Obergrenzen der Schlüsselableitung beim Öffnen einer .p12. node-forge prüft nur
 * die Untergrenze und rechnet synchron in reinem JavaScript; ohne Deckel blockiert
 * eine winzige Datei mit riesiger Iterationszahl den Prozess. Übliche Werkzeuge
 * verwenden 2.048 (OpenSSL), 2.000 (Windows) oder 10.000 (Java) Iterationen.
 */
export const MAX_P12_ITERATIONS = 100_000;
export const MAX_P12_TOTAL_ITERATIONS = 300_000;
/** RSA-Signaturen rechnet node-forge in reinem JavaScript; größere Schlüssel werden abgewiesen. */
export const MAX_RSA_KEY_BITS = 4096;
/** Schwache Schlüssel (unter 2048 Bit) sind für prüfbare Signaturen nicht zulässig. */
export const MIN_RSA_KEY_BITS = 2048;
/** Passphrasen landen im Worker und in der Schlüsselableitung; übliche Werkzeuge bleiben weit darunter. */
export const MAX_P12_PASSPHRASE_LENGTH = 1024;

const CERT_OPEN_ERROR =
  "Zertifikat oder Passwort ungültig — die Datei ließ sich nicht öffnen.";
const CERT_KEY_SIZE_ERROR = `Der Schlüssel des Zertifikats ist zu klein, zu groß oder kein RSA-Schlüssel (${MIN_RSA_KEY_BITS} bis ${MAX_RSA_KEY_BITS} Bit).`;
const CERT_MATCH_ERROR = "Die .p12 muss genau ein Zertifikat zum privaten Schlüssel enthalten.";

// @signpdf benötigt einen pkcs8ShroudedKeyBag (OpenSSL-Standard für .p12).
const CERT_NO_KEY_ERROR = "Die .p12 enthält keinen kompatiblen privaten Schlüssel (pkcs8ShroudedKeyBag erwartet).";

/** `signer`: das Zertifikat, dessen öffentlicher Schlüssel zum privaten Schlüssel passt (dasselbe, mit dem signiert wird). */
function certInfoFrom(signer: forge.pki.Certificate): CertInfo {
  return {
    subjectCN: cn(signer.subject.attributes),
    issuerCN: cn(signer.issuer.attributes),
    notBefore: signer.validity.notBefore,
    notAfter: signer.validity.notAfter,
  };
}

// Eigener Worker: Öffnen (Schlüsselableitung bis zum Deckel) und Signieren (SHA-256
// über das ganze PDF, RSA in reinem JavaScript) laufen nie auf dem Event-Loop des
// Servers. node-forge wird wie bei der PDF-Textextraktion relativ zum
// Arbeitsverzeichnis aufgelöst (serverExternalPackages). Die Signatur entspricht
// @signpdf/signer-p12 (PKCS#7 detached, SHA-256, signierte Attribute in dieser Reihenfolge).
const P12_WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const forge = require("node-forge");
const { perStep, total, maxKeyBits, minKeyBits } = workerData;
let used = 0;
const check = (count) => {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > perStep || (used += count) > total) throw new Error("iterations");
};
for (const [host, key, index] of [[forge.pkcs12, "generateKey", 3], [forge.pbe, "generatePkcs12Key", 3], [forge.pkcs5, "pbkdf2", 2]]) {
  const original = host[key];
  host[key] = function (...args) { check(args[index]); return original.apply(this, args); };
}
let stage = "open";
try {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(workerData.bytes).toString("binary")));
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, workerData.passphrase);
  const keys = (p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || []).filter((bag) => bag.key);
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((bag) => bag.cert).map((bag) => bag.cert);
  const key = keys.length ? keys[0].key : null;
  stage = "key";
  if (key && (!key.n || !key.e || typeof key.n.bitLength !== "function" || key.n.bitLength() > maxKeyBits || key.n.bitLength() < minKeyBits)) throw new Error("key");
  // Inspection and signing use the same certificate: exactly one whose public key matches the key.
  stage = "match";
  const matching = key ? certs.filter((cert) => { const pub = cert.publicKey; return pub && pub.n && pub.e && key.n.compareTo(pub.n) === 0 && key.e.compareTo(pub.e) === 0; }) : [];
  if (key && matching.length !== 1) throw new Error("match");
  const certificate = matching[0];
  stage = "sign";
  if (workerData.mode === "inspect") {
    parentPort.postMessage({ ok: true, hasKey: !!key, certs: certificate ? [forge.pki.certificateToPem(certificate)] : [] });
  } else {
    if (!key || !certificate) throw new Error("key");
    const p7 = forge.pkcs7.createSignedData();
    p7.content = forge.util.createBuffer(Buffer.from(workerData.content).toString("binary"));
    for (const cert of certs) p7.addCertificate(cert);
    p7.addSigner({
      key, certificate, digestAlgorithm: forge.pki.oids.sha256,
      authenticatedAttributes: [
        { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
        { type: forge.pki.oids.signingTime, value: new Date(workerData.signingTime) },
        { type: forge.pki.oids.messageDigest },
      ],
    });
    p7.sign({ detached: true });
    const der = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), "binary");
    const signature = new Uint8Array(der).buffer;
    parentPort.postMessage({ ok: true, signature }, [signature]);
  }
} catch {
  parentPort.postMessage({ ok: false, reason: stage === "key" ? "key-size" : stage });
}
`;

const P12_WORKER_TIMEOUT_MS = 30_000;
const MAX_PARALLEL_P12_WORKERS = 2;
/** Öffentliche/Siegel-Aufträge nutzen höchstens einen Worker und eine eigene kleine Warteschlange,
 * damit anonyme Portal-Einreichungen nie alle Plätze für angemeldete Signierende blockieren. */
const MAX_PUBLIC_P12_WORKERS = 1;
const MAX_WAITING_P12_WORKERS = 16;
const MAX_PUBLIC_WAITING_P12_WORKERS = 4;
const P12_QUEUE_TIMEOUT_MS = 30_000;
const P12_BUSY_ERROR = "Gerade werden zu viele Zertifikate geprüft oder Dokumente signiert. Bitte kurz warten und erneut versuchen.";

export type P12Priority = "internal" | "public";

let activeP12Workers = 0;
let activePublicP12Workers = 0;
const p12InternalWaiting: { resolve: () => void }[] = [];
const p12PublicWaiting: { resolve: () => void }[] = [];
/** Aktive oder wartende Aufträge je Person: höchstens einer, weitere werden sofort abgewiesen. */
const p12Keys = new Set<string>();

/** Reserviert einen P12-Worker-Platz; exportiert für Unit-Tests der Prioritätsisolation. */
export async function acquireP12Slot(key?: string, priority: P12Priority = "internal"): Promise<() => void> {
  if (key != null && p12Keys.has(key)) throw new CertError(P12_BUSY_ERROR, true);
  const isPublic = priority === "public";
  const canRunNow = isPublic
    ? activeP12Workers < MAX_PARALLEL_P12_WORKERS &&
      activePublicP12Workers < MAX_PUBLIC_P12_WORKERS &&
      p12InternalWaiting.length === 0 &&
      p12PublicWaiting.length === 0
    : activeP12Workers < MAX_PARALLEL_P12_WORKERS &&
      p12InternalWaiting.length === 0;

  if (!canRunNow) {
    const queue = isPublic ? p12PublicWaiting : p12InternalWaiting;
    const maxWaiting = isPublic ? MAX_PUBLIC_WAITING_P12_WORKERS : MAX_WAITING_P12_WORKERS;
    if (queue.length >= maxWaiting) throw new CertError(P12_BUSY_ERROR, true);
    if (key != null) p12Keys.add(key);
    try {
      await new Promise<void>((resolve, reject) => {
        const waiter = { resolve: () => { clearTimeout(timer); resolve(); } };
        const timer = setTimeout(() => {
          const index = queue.indexOf(waiter);
          if (index >= 0) queue.splice(index, 1);
          reject(new CertError(P12_BUSY_ERROR, true));
        }, P12_QUEUE_TIMEOUT_MS);
        timer.unref?.();
        queue.push(waiter);
      });
    } catch (error) {
      if (key != null) p12Keys.delete(key);
      throw error;
    }
    // The releasing job handed its slot over (counters already updated by releaser).
  } else {
    if (key != null) p12Keys.add(key);
    activeP12Workers++;
    if (isPublic) activePublicP12Workers++;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (key != null) p12Keys.delete(key);
    if (isPublic) activePublicP12Workers = Math.max(0, activePublicP12Workers - 1);
    const nextInternal = p12InternalWaiting.shift();
    if (nextInternal) {
      nextInternal.resolve();
      return;
    }
    if (activePublicP12Workers < MAX_PUBLIC_P12_WORKERS) {
      const nextPublic = p12PublicWaiting.shift();
      if (nextPublic) {
        activePublicP12Workers++;
        nextPublic.resolve();
        return;
      }
    }
    activeP12Workers = Math.max(0, activeP12Workers - 1);
  };
}

type P12WorkerResult =
  | { ok: true; hasKey: boolean; certs: string[] }
  | { ok: true; signature: ArrayBuffer }
  | { ok: false; reason?: string };

async function runP12Worker(
  data: { mode: "inspect" | "sign"; p12: Buffer; passphrase: string; content?: Buffer; signingTime?: number },
  slotKey: string | undefined,
  priority: P12Priority = "internal",
): Promise<P12WorkerResult> {
  if (data.passphrase.length > MAX_P12_PASSPHRASE_LENGTH) throw new CertError(CERT_OPEN_ERROR);
  const release = await acquireP12Slot(slotKey, priority);
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const bytes = new Uint8Array(data.p12).buffer;
    const content = data.content ? new Uint8Array(data.content).buffer : undefined;
    const result = await new Promise<P12WorkerResult>((resolve, reject) => {
      worker = new Worker(P12_WORKER_SOURCE, {
        eval: true,
        workerData: {
          mode: data.mode,
          bytes,
          content,
          signingTime: data.signingTime,
          passphrase: data.passphrase,
          perStep: MAX_P12_ITERATIONS,
          total: MAX_P12_TOTAL_ITERATIONS,
          maxKeyBits: MAX_RSA_KEY_BITS,
          minKeyBits: MIN_RSA_KEY_BITS,
        },
        transferList: content ? [bytes, content] : [bytes],
        execArgv: [],
        env: {},
        stdout: true,
        stderr: true,
        // Signieren hält das PDF zweimal als Binärstring (node-forge).
        resourceLimits: data.mode === "sign"
          ? { maxOldGenerationSizeMb: 320, maxYoungGenerationSizeMb: 32 }
          : { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 },
      });
      worker.stdout.resume();
      worker.stderr.resume();
      timer = setTimeout(() => reject(new CertError(CERT_OPEN_ERROR)), P12_WORKER_TIMEOUT_MS);
      worker.once("message", resolve);
      worker.once("error", () => reject(new CertError(CERT_OPEN_ERROR)));
      worker.once("exit", () => reject(new CertError(CERT_OPEN_ERROR)));
    });
    if (!result.ok) throw new CertError(result.reason === "key-size" ? CERT_KEY_SIZE_ERROR : result.reason === "match" ? CERT_MATCH_ERROR : CERT_OPEN_ERROR);
    return result;
  } finally {
    if (timer) clearTimeout(timer);
    // Erst nach dem Beenden freigeben: sonst startet ein neuer Worker, während ein
    // abgelaufener noch Speicher hält (MAX_PARALLEL_P12_WORKERS).
    await worker?.terminate().catch(() => {});
    release();
  }
}

/**
 * Öffnet eine .p12 mit der Passphrase und liest Inhaber/Gültigkeit des
 * Signatur-Zertifikats in einem Worker mit Zeit-, Speicher-, Iterations- und
 * Parallelitätsgrenze. Wirft CertError bei falscher Passphrase, fehlendem
 * (kompatiblem) oder zu großem Schlüssel oder fehlendem Zertifikat.
 * `slotKey` (z. B. `user:<id>`) erlaubt höchstens einen gleichzeitigen Auftrag je Person.
 */
export async function inspectP12Isolated(
  p12Der: Buffer,
  passphrase: string,
  slotKey?: string,
): Promise<CertInfo> {
  return (await inspectP12IsolatedWithLeaf(p12Der, passphrase, slotKey)).info;
}

/**
 * Wie `inspectP12Isolated`, liefert zusätzlich das Unterzeichner-Zertifikat aus demselben
 * Worker-Durchlauf (kein zweites, unbegrenztes Öffnen auf dem Event-Loop).
 */
export async function inspectP12IsolatedWithLeaf(
  p12Der: Buffer,
  passphrase: string,
  slotKey?: string,
): Promise<{ info: CertInfo; leaf: forge.pki.Certificate }> {
  const result = await runP12Worker({ mode: "inspect", p12: p12Der, passphrase }, slotKey);
  if (!("certs" in result)) throw new CertError(CERT_OPEN_ERROR);
  if (!result.hasKey) throw new CertError(CERT_NO_KEY_ERROR);
  if (result.certs.length !== 1) throw new CertError(CERT_MATCH_ERROR);
  let leaf: forge.pki.Certificate;
  try {
    leaf = forge.pki.certificateFromPem(result.certs[0]);
  } catch {
    throw new CertError(CERT_OPEN_ERROR);
  }
  return { info: certInfoFrom(leaf), leaf };
}

/**
 * Erstellt die detached PKCS#7-/CMS-Signatur (SHA-256) über `content` im Worker —
 * dieselbe Struktur wie @signpdf/signer-p12, aber mit Iterations- und Schlüsselgrößen-
 * deckel und ohne den Event-Loop zu blockieren.
 */
export async function signCmsIsolated(
  p12Der: Buffer,
  passphrase: string,
  content: Buffer,
  signingTime: Date = new Date(),
  slotKey?: string,
  priority: P12Priority = "internal",
): Promise<Buffer> {
  const result = await runP12Worker({ mode: "sign", p12: p12Der, passphrase, content, signingTime: signingTime.getTime() }, slotKey, priority);
  if (!("signature" in result)) throw new CertError(CERT_OPEN_ERROR);
  return Buffer.from(result.signature);
}

/** Für die verschlüsselte Speicherung: .p12-Bytes (base64) + Passphrase. */
export function encryptCert(
  p12Der: Buffer,
  passphrase: string,
): { p12Enc: string; passEnc: string } {
  return {
    p12Enc: encryptSecret(p12Der.toString("base64")),
    passEnc: encryptSecret(passphrase),
  };
}

/** Entschlüsselt das gespeicherte Zertifikat eines Nutzers (null = keins). */
export function decryptUserCert(u: {
  certP12Enc: string | null;
  certPassEnc: string | null;
}): { p12: Buffer; passphrase: string } | null {
  if (!u.certP12Enc || !u.certPassEnc) return null;
  return {
    p12: Buffer.from(decryptSecret(u.certP12Enc), "base64"),
    passphrase: decryptSecret(u.certPassEnc),
  };
}
