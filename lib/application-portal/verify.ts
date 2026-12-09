// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Prüfung von Antrags-PDFs und Antragsbescheiden (docs/ANTRAGSPORTAL_PLAN.md, Phase 9).
// Grundlage sind die gespeicherten Prüfsummen; hochgeladene Dateien werden nur im
// Arbeitsspeicher verarbeitet und nie gespeichert.
import { createHash } from "node:crypto";
import { and, desc, eq, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationVersions, attachments, cards, decisionHashes, sealCertificates } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";

export const MAX_VERIFY_BYTES = 25 * 1024 * 1024;

/**
 * Hinweis, wenn das Siegelzertifikat eines Antrags inzwischen als kompromittiert markiert ist.
 * Die Prüfsumme stimmt weiterhin (die Datei ist die in Orlina gespeicherte), das Siegel allein
 * belegt die Echtheit aber nicht mehr.
 */
export function compromisedSealWarning(compromisedAt: Date | null): string | undefined {
  if (!compromisedAt) return undefined;
  const day = compromisedAt.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long" });
  return `Achtung: Das Siegelzertifikat dieses Antrags wurde am ${day} als kompromittiert markiert. Die Datei stimmt mit dem in Orlina gespeicherten Antrag überein; das Siegel im PDF allein ist aber kein Echtheitsnachweis mehr.`;
}
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Download-Schutz: weicht eine gespeicherte Datei von ihrer Prüfsumme ab, wird sie nicht ausgeliefert. */
export async function verifyStoredApplicationPdf(attachmentId: number, bytes: Buffer): Promise<boolean> {
  const [version] = await db.select({ sha: applicationVersions.pdfSha256 }).from(applicationVersions).where(eq(applicationVersions.pdfAttachmentId, attachmentId)).limit(1);
  if (version?.sha) return sha(bytes) === version.sha;
  const [attachment] = await db.select({ kind: attachments.kind }).from(attachments).where(eq(attachments.id, attachmentId));
  if (attachment?.kind !== "decision") return true;
  const [latest] = await db.select({ sha: decisionHashes.sha256 }).from(decisionHashes).where(eq(decisionHashes.attachmentId, attachmentId)).orderBy(desc(decisionHashes.id)).limit(1);
  return !latest || latest.sha === sha(bytes);
}

export type VerifyResult =
  | { status: "application"; number: string | null; version: number; submittedAt: Date; current: boolean; withdrawn: boolean; cardId: number; sealCompromisedAt: Date | null }
  | { status: "decision"; number: string | null; decision: "approved" | "rejected" | null; recordedAt: Date; cardId: number }
  | { status: "modified"; kind: "application" | "decision"; number: string | null; version: number | null; cardId: number }
  | { status: "unknown" };

/**
 * Prüft eine Datei. `canSeeUnlockedDecision` entscheidet, ob Bescheide noch nicht
 * gesperrter Karten erkannt werden (intern bei Board-Lesezugriff, öffentlich nie).
 */
export async function verifyDocument(bytes: Buffer, canSeeUnlockedDecision: (cardId: number) => Promise<boolean> = async () => false): Promise<VerifyResult> {
  if (!bytes.length || bytes.length > MAX_VERIFY_BYTES) return { status: "unknown" };
  const digest = sha(bytes);
  const versions = await db.select({ id: applicationVersions.id, cardId: applicationVersions.cardId, version: applicationVersions.version, submittedAt: applicationVersions.submittedAt, supersededAt: applicationVersions.supersededAt, number: cards.number, withdrawnAt: cards.withdrawnAt, sealCompromisedAt: sealCertificates.compromisedAt })
    .from(applicationVersions).innerJoin(cards, and(activeRows.cards, eq(cards.id, applicationVersions.cardId))).leftJoin(sealCertificates, eq(sealCertificates.id, applicationVersions.sealCertificateId)).where(eq(applicationVersions.pdfSha256, digest)).limit(1);
  if (versions[0]) {
    const row = versions[0];
    return { status: "application", number: row.number, version: row.version, submittedAt: row.submittedAt, current: row.supersededAt == null, withdrawn: row.withdrawnAt != null, cardId: row.cardId, sealCompromisedAt: row.sealCompromisedAt ?? null };
  }
  const decisions = await db.select({ cardId: decisionHashes.cardId, attachmentId: decisionHashes.attachmentId, recordedAt: decisionHashes.recordedAt, number: cards.number, decision: cards.applicationDecision, lockedAt: cards.lockedAt })
    .from(decisionHashes).innerJoin(cards, and(activeRows.cards, eq(cards.id, decisionHashes.cardId))).where(eq(decisionHashes.sha256, digest)).orderBy(desc(decisionHashes.id));
  for (const row of decisions) {
    const [live] = await db.select({ id: attachments.id }).from(attachments).where(and(eq(attachments.id, row.attachmentId), eq(attachments.kind, "decision")));
    if (!live) continue;
    if (row.lockedAt || await canSeeUnlockedDecision(row.cardId)) return { status: "decision", number: row.number, decision: row.decision, recordedAt: row.recordedAt, cardId: row.cardId };
  }
  // Verändert: Die Datei beginnt mit einem bekannten Dokument, wurde danach aber ergänzt.
  const candidates = await db.select({ cardId: applicationVersions.cardId, version: applicationVersions.version, length: applicationVersions.pdfLength, sha: applicationVersions.pdfSha256, number: cards.number })
    .from(applicationVersions).innerJoin(cards, and(activeRows.cards, eq(cards.id, applicationVersions.cardId))).where(lte(applicationVersions.pdfLength, bytes.length - 1));
  const decisionCandidates = await db.select({ cardId: decisionHashes.cardId, length: decisionHashes.length, sha: decisionHashes.sha256, number: cards.number, lockedAt: cards.lockedAt })
    .from(decisionHashes).innerJoin(cards, and(activeRows.cards, eq(cards.id, decisionHashes.cardId))).where(lte(decisionHashes.length, bytes.length - 1));
  const lengths = [...new Set([...candidates.map((row) => row.length ?? 0), ...decisionCandidates.map((row) => row.length)])].filter((length) => length > 0).sort((a, b) => a - b);
  if (!lengths.length) return { status: "unknown" };
  // Ein durchlaufender Hash mit Kopien je Länge: linearer Aufwand über die Datei.
  const hash = createHash("sha256");
  let offset = 0;
  const prefixes = new Map<number, string>();
  for (const length of lengths) { hash.update(bytes.subarray(offset, length)); offset = length; prefixes.set(length, hash.copy().digest("hex")); }
  const modified = candidates.find((row) => row.length != null && prefixes.get(row.length) === row.sha);
  if (modified) return { status: "modified", kind: "application", number: modified.number, version: modified.version, cardId: modified.cardId };
  for (const row of decisionCandidates) {
    if (prefixes.get(row.length) !== row.sha) continue;
    if (row.lockedAt || await canSeeUnlockedDecision(row.cardId)) return { status: "modified", kind: "decision", number: row.number, version: null, cardId: row.cardId };
  }
  return { status: "unknown" };
}

