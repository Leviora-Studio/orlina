// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Siegelzertifikat der Instanz (docs/ANTRAGSPORTAL_PLAN.md, Phase 3). Orlina siegelt
// jedes eingereichte Antrags-PDF mit einer Zertifizierungssignatur ohne erlaubte
// Änderungen. Das Zertifikat wird erzeugt oder hochgeladen und verschlüsselt mit
// ENCRYPTION_KEY gespeichert; frühere Zertifikate bleiben zur Prüfung erhalten.
import { createHash, generateKeyPair, randomBytes } from "node:crypto";
import { promisify } from "node:util";
import forge from "node-forge";
import { desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { sealCertificates, type SealCertificate, type User } from "@/lib/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { isLiveAdmin } from "@/lib/authz";
import { CertError, inspectP12IsolatedWithLeaf } from "@/lib/cert";
import { signPdf } from "@/lib/sign";

export class SealError extends Error {}

const PURPOSE = "Orlina Antragssiegel";

function requireAdmin(user: User) {
  if (!user.isActive || user.role !== "admin") throw new SealError("Nur Administrationskonten verwalten das Siegelzertifikat.");
}

/** SHA-256-Fingerabdruck eines DER-Zertifikats in der üblichen Schreibweise AB:CD:… */
export function certificateFingerprint(der: Buffer): string {
  return createHash("sha256").update(der).digest("hex").toUpperCase().match(/.{2}/g)!.join(":");
}

function certificateDer(cert: forge.pki.Certificate): Buffer {
  return Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), "binary");
}

async function store(user: User, input: { p12: Buffer; passphrase: string; source: "generated" | "uploaded" }): Promise<SealCertificate> {
  // Ein Durchlauf im Worker mit Iterations-, Zeit- und Speichergrenze (nicht auf dem Event-Loop).
  const { info, leaf } = await inspectP12IsolatedWithLeaf(input.p12, input.passphrase, `user:${user.id}`);
  const der = certificateDer(leaf);
  const fingerprint = certificateFingerprint(der);
  if (info.notAfter.getTime() <= Date.now()) throw new SealError("Das Zertifikat ist bereits abgelaufen.");
  if (info.notBefore.getTime() > Date.now()) throw new SealError("Das Zertifikat ist noch nicht gültig.");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x5345414c})`);
    if (!await isLiveAdmin(tx, user.id, user.sessionVersion)) throw new SealError("Nur Administrationskonten dürfen Siegelzertifikate verwalten.");
    const [duplicate] = await tx.select({ id: sealCertificates.id }).from(sealCertificates).where(eq(sealCertificates.fingerprintSha256, fingerprint));
    if (duplicate) throw new SealError("Dieses Zertifikat ist bereits hinterlegt.");
    // Ein neues Zertifikat gilt nur für neue Anträge; das bisherige wird stillgelegt.
    await tx.update(sealCertificates).set({ retiredAt: new Date() }).where(isNull(sealCertificates.retiredAt));
    const [row] = await tx.insert(sealCertificates).values({
      certPem: forge.pki.certificateToPem(leaf), p12Enc: encryptSecret(input.p12.toString("base64")), passEnc: encryptSecret(input.passphrase),
      subject: info.subjectCN ?? "Unbenanntes Zertifikat", fingerprintSha256: fingerprint, notBefore: info.notBefore, notAfter: info.notAfter,
      source: input.source, createdBy: user.id,
    }).returning();
    return row;
  });
}

/**
 * Zertifikatsnamen bleiben ASCII: node-forge kodiert Nicht-ASCII-Namen in der
 * CMS-Signatur anders als im Zertifikat, Prüfprogramme fänden das Zertifikat sonst nicht.
 */
function asciiName(value: string): string {
  const replaced = value.replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue").replace(/ß/g, "ss");
  return replaced.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim().slice(0, 100);
}

/** Erzeugt ein selbst signiertes Siegelzertifikat (RSA 3072, 10 Jahre) und aktiviert es. */
export async function generateSealCertificate(user: User, organization: string): Promise<SealCertificate> {
  requireAdmin(user);
  const org = asciiName(organization) || "Orlina";
  // Asynchron: RSA-3072-Erzeugung dauert und blockierte sonst den Event-Loop.
  const { privateKey, publicKey } = await promisify(generateKeyPair)("rsa", { modulusLength: 3072, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  const key = forge.pki.privateKeyFromPem(privateKey);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = `01${randomBytes(15).toString("hex")}`;
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 60_000);
  cert.validity.notAfter = new Date(now.getTime());
  cert.validity.notAfter.setFullYear(now.getFullYear() + 10);
  // UTF8String, damit Umlaute und Gedankenstrich korrekt kodiert werden.
  const utf8 = (name: string, value: string) => ({ name, value, valueTagClass: forge.asn1.Type.UTF8 as unknown as forge.asn1.Class });
  const attrs = [utf8("commonName", `${org} - ${PURPOSE}`), utf8("organizationName", org)];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: false, critical: true },
    { name: "keyUsage", digitalSignature: true, nonRepudiation: true, critical: true },
    { name: "subjectKeyIdentifier" },
  ]);
  cert.sign(key, forge.md.sha256.create());
  const passphrase = randomBytes(24).toString("base64url");
  const p12Asn1 = forge.pkcs12.toPkcs12Asn1(key, [cert], passphrase, { algorithm: "3des", friendlyName: PURPOSE });
  const p12 = Buffer.from(forge.asn1.toDer(p12Asn1).getBytes(), "binary");
  return store(user, { p12, passphrase, source: "generated" });
}

/** Hinterlegt eine hochgeladene .p12 als neues Siegelzertifikat. */
export async function uploadSealCertificate(user: User, p12: Buffer, passphrase: string): Promise<SealCertificate> {
  requireAdmin(user);
  if (!p12.length || p12.length > 1024 * 1024) throw new SealError("Bitte eine .p12-Datei bis 1 MB hochladen.");
  try { return await store(user, { p12, passphrase, source: "uploaded" }); }
  catch (error) {
    if (error instanceof SealError) throw error;
    if (error instanceof CertError) throw new SealError(error.message);
    // Datenbank- und Laufzeitfehler nie an den Browser (Query-Text samt verschlüsselten Parametern).
    console.error("[seal] upload failed:", error instanceof Error ? error.name : "Error");
    throw new SealError("Das Zertifikat konnte nicht gespeichert werden.");
  }
}

/** Markiert ein Zertifikat als kompromittiert und legt es still. */
export async function markSealCompromised(user: User, id: number): Promise<void> {
  requireAdmin(user);
  const now = new Date();
  await db.transaction(async (tx) => {
    if (!await isLiveAdmin(tx, user.id, user.sessionVersion)) throw new SealError("Nur Administrationskonten dürfen Siegelzertifikate verwalten.");
    const [row] = await tx.select().from(sealCertificates).where(eq(sealCertificates.id, id)).for("update");
    if (!row) throw new SealError("Zertifikat nicht gefunden.");
    if (row.compromisedAt) return;
    await tx.update(sealCertificates).set({ compromisedAt: now, retiredAt: row.retiredAt ?? now }).where(eq(sealCertificates.id, id));
  });
}

export async function listSealCertificates(): Promise<SealCertificate[]> {
  return db.select().from(sealCertificates).orderBy(desc(sealCertificates.activatedAt), desc(sealCertificates.id));
}

/** Öffentliche Angaben (ohne Schlüsselmaterial) für die Seite „Antragssiegel“. */
export async function publicSealCertificates() {
  return (await listSealCertificates()).map((row) => ({ id: row.id, subject: row.subject, fingerprint: row.fingerprintSha256, notBefore: row.notBefore, notAfter: row.notAfter, activatedAt: row.activatedAt, retiredAt: row.retiredAt, compromisedAt: row.compromisedAt, source: row.source }));
}

export async function activeSealCertificate(): Promise<SealCertificate | null> {
  const [row] = await db.select().from(sealCertificates).where(isNull(sealCertificates.retiredAt));
  if (!row || row.notAfter.getTime() <= Date.now() || row.notBefore.getTime() > Date.now()) return null;
  return row;
}

/** Siegelt ein PDF mit dem aktiven Zertifikat (Zertifizierung, keine Änderungen erlaubt). */
export async function sealPdf(pdf: Buffer, certificate: SealCertificate, reason = "Eingangssiegel Orlina"): Promise<Buffer> {
  const p12 = Buffer.from(decryptSecret(certificate.p12Enc), "base64");
  const passphrase = decryptSecret(certificate.passEnc);
  return signPdf(pdf, { p12, passphrase, signerName: certificate.subject, dateLabel: "", reason, certify: 1, priority: "public" });
}
