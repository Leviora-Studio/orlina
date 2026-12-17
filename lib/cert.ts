// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Worker } from "node:worker_threads";
import forge from "node-forge";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { sanitizeSingleLine } from "@/lib/text";

export class CertError extends Error {
  constructor(message: string) {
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

/** Leaf-/Unterzeichner-Zertifikat: bevorzugt Nicht-CA, sonst das erste. */
function pickLeaf(certs: forge.pki.Certificate[]): forge.pki.Certificate {
  const leaf = certs.find((c) => {
    const bc = c.getExtension("basicConstraints") as
      | { cA?: boolean }
      | undefined;
    return !bc || bc.cA !== true;
  });
  return leaf ?? certs[0];
}

/**
 * Obergrenzen der Schlüsselableitung beim Öffnen einer .p12. node-forge prüft nur
 * die Untergrenze und rechnet synchron in reinem JavaScript; ohne Deckel blockiert
 * eine winzige Datei mit riesiger Iterationszahl den Prozess. Übliche Werkzeuge
 * verwenden 2.048 (OpenSSL), 2.000 (Windows) oder 10.000 (Java) Iterationen.
 */
export const MAX_P12_ITERATIONS = 100_000;
export const MAX_P12_TOTAL_ITERATIONS = 300_000;

const CERT_OPEN_ERROR =
  "Zertifikat oder Passwort ungültig — die Datei ließ sich nicht öffnen.";

type ForgeKdfHost = Record<string, (...args: unknown[]) => unknown>;

/**
 * Führt `run` synchron mit begrenzten Iterationszahlen aus: MAC
 * (pkcs12.generateKey), PKCS#12-PBE (pbe.generatePkcs12Key) und PBES2
 * (pkcs5.pbkdf2), auch für Taschen in verschlüsselten Inhalten.
 */
function withIterationLimit<T>(run: () => T): T {
  let used = 0;
  const check = (count: unknown) => {
    if (
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      count > MAX_P12_ITERATIONS ||
      (used += count) > MAX_P12_TOTAL_ITERATIONS
    )
      throw new CertError(CERT_OPEN_ERROR);
  };
  const targets: [ForgeKdfHost, string, number][] = [
    [forge.pkcs12 as unknown as ForgeKdfHost, "generateKey", 3],
    [(forge as unknown as { pbe: ForgeKdfHost }).pbe, "generatePkcs12Key", 3],
    [forge.pkcs5 as unknown as ForgeKdfHost, "pbkdf2", 2],
  ];
  const originals = targets.map(([host, key]) => host[key]);
  targets.forEach(([host, key, index], i) => {
    host[key] = function (this: unknown, ...args: unknown[]) {
      check(args[index]);
      return originals[i].apply(this, args);
    };
  });
  try {
    return run();
  } finally {
    targets.forEach(([host, key], i) => {
      host[key] = originals[i];
    });
  }
}

function certInfoFrom(hasKey: boolean, certs: forge.pki.Certificate[]): CertInfo {
  // @signpdf benötigt einen pkcs8ShroudedKeyBag (OpenSSL-Standard für .p12).
  if (!hasKey) {
    throw new CertError(
      "Die .p12 enthält keinen kompatiblen privaten Schlüssel (pkcs8ShroudedKeyBag erwartet).",
    );
  }
  if (!certs.length) throw new CertError("Die .p12 enthält kein Zertifikat.");
  const signer = pickLeaf(certs);
  return {
    subjectCN: cn(signer.subject.attributes),
    issuerCN: cn(signer.issuer.attributes),
    notBefore: signer.validity.notBefore,
    notAfter: signer.validity.notAfter,
  };
}

/**
 * Öffnet eine .p12 mit der Passphrase und liest Inhaber/Gültigkeit des
 * Signatur-Zertifikats. Wirft CertError bei falscher Passphrase, fehlendem
 * (kompatiblem) Schlüssel oder fehlendem Zertifikat — zur Validierung beim
 * Hochladen. Synchron mit Iterationsdeckel; für neue, ungeprüfte Uploads
 * `inspectP12Isolated` verwenden.
 */
export function inspectP12(p12Der: Buffer, passphrase: string): CertInfo {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(
      forge.util.createBuffer(p12Der.toString("binary")),
    );
    p12 = withIterationLimit(() =>
      forge.pkcs12.pkcs12FromAsn1(asn1, false, passphrase),
    );
  } catch {
    throw new CertError(CERT_OPEN_ERROR);
  }
  const keyBags = p12.getBags({
    bagType: forge.pki.oids.pkcs8ShroudedKeyBag,
  });
  const certBags = p12.getBags({ bagType: forge.pki.oids.certBag });
  return certInfoFrom(
    (keyBags[forge.pki.oids.pkcs8ShroudedKeyBag] ?? []).length > 0,
    (certBags[forge.pki.oids.certBag] ?? [])
      .map((b) => b.cert)
      .filter((c): c is forge.pki.Certificate => !!c),
  );
}

// Eigener Worker: Auch eine erlaubte Ableitung (bis zum Deckel) läuft nicht auf
// dem Event-Loop des Servers. node-forge wird wie bei der PDF-Textextraktion
// relativ zum Arbeitsverzeichnis aufgelöst (serverExternalPackages).
const P12_WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const forge = require("node-forge");
const { perStep, total } = workerData;
let used = 0;
const check = (count) => {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > perStep || (used += count) > total) throw new Error("iterations");
};
for (const [host, key, index] of [[forge.pkcs12, "generateKey", 3], [forge.pbe, "generatePkcs12Key", 3], [forge.pkcs5, "pbkdf2", 2]]) {
  const original = host[key];
  host[key] = function (...args) { check(args[index]); return original.apply(this, args); };
}
try {
  const asn1 = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(workerData.bytes).toString("binary")));
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, workerData.passphrase);
  const keys = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag] || [];
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || []).filter((bag) => bag.cert).map((bag) => forge.pki.certificateToPem(bag.cert));
  parentPort.postMessage({ ok: true, hasKey: keys.length > 0, certs });
} catch {
  parentPort.postMessage({ ok: false });
}
`;

const P12_WORKER_TIMEOUT_MS = 20_000;
const MAX_PARALLEL_P12_WORKERS = 2;
let activeP12Workers = 0;

/**
 * Wie `inspectP12`, aber die Schlüsselableitung läuft in einem Worker mit
 * Zeit-, Speicher- und Parallelitätsgrenze (für hochgeladene Dateien).
 */
export async function inspectP12Isolated(
  p12Der: Buffer,
  passphrase: string,
): Promise<CertInfo> {
  return (await inspectP12IsolatedWithLeaf(p12Der, passphrase)).info;
}

/**
 * Wie `inspectP12Isolated`, liefert zusätzlich das Unterzeichner-Zertifikat aus demselben
 * Worker-Durchlauf (kein zweites, unbegrenztes Öffnen auf dem Event-Loop).
 */
export async function inspectP12IsolatedWithLeaf(
  p12Der: Buffer,
  passphrase: string,
): Promise<{ info: CertInfo; leaf: forge.pki.Certificate }> {
  if (activeP12Workers >= MAX_PARALLEL_P12_WORKERS) {
    throw new CertError(
      "Gerade werden zu viele Zertifikate geprüft. Bitte kurz warten und erneut versuchen.",
    );
  }
  activeP12Workers++;
  let worker: Worker | undefined;
  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await new Promise<
      { ok: true; hasKey: boolean; certs: string[] } | { ok: false }
    >((resolve, reject) => {
      const bytes = new Uint8Array(p12Der).buffer;
      worker = new Worker(P12_WORKER_SOURCE, {
        eval: true,
        workerData: {
          bytes,
          passphrase,
          perStep: MAX_P12_ITERATIONS,
          total: MAX_P12_TOTAL_ITERATIONS,
        },
        transferList: [bytes],
        execArgv: [],
        env: {},
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: 96, maxYoungGenerationSizeMb: 16 },
      });
      worker.stdout.resume();
      worker.stderr.resume();
      timer = setTimeout(() => reject(new CertError(CERT_OPEN_ERROR)), P12_WORKER_TIMEOUT_MS);
      worker.once("message", resolve);
      worker.once("error", () => reject(new CertError(CERT_OPEN_ERROR)));
      worker.once("exit", () => reject(new CertError(CERT_OPEN_ERROR)));
    });
    if (!result.ok) throw new CertError(CERT_OPEN_ERROR);
    let certs: forge.pki.Certificate[];
    try {
      certs = result.certs.map((pem) => forge.pki.certificateFromPem(pem));
    } catch {
      throw new CertError(CERT_OPEN_ERROR);
    }
    return { info: certInfoFrom(result.hasKey, certs), leaf: pickLeaf(certs) };
  } finally {
    if (timer) clearTimeout(timer);
    void worker?.terminate();
    activeP12Workers--;
  }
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
