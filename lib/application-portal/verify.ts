// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Prüfung von Antrags-PDFs und Antragsbescheiden (docs/ANTRAGSPORTAL_PLAN.md, Phase 9).
// Grundlage sind die gespeicherten Prüfsummen; hochgeladene Dateien werden nur im
// Arbeitsspeicher verarbeitet und nie gespeichert.
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationVersions, attachments, cards, decisionHashes, sealCertificates } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { uploadContentError } from "@/lib/attachments";
import { createSlotLimiter } from "@/lib/concurrency";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";

export const MAX_VERIFY_BYTES = 25 * 1024 * 1024;

/**
 * Gleichzeitige Prüfungen: Jede hält bis zu 25 MB und die Prüfsummenlisten im Speicher.
 * Öffentliche und interne Prüfungen haben getrennte Plätze, damit anonyme Uploads die
 * interne Prüfung nicht aussperren; intern höchstens eine je Person. Ist kein Platz
 * frei, wird sofort abgewiesen statt gewartet.
 */
const verifySlots = {
  public: createSlotLimiter({ global: 2, perKey: 1 }),
  internal: createSlotLimiter({ global: 2, perKey: 1 }),
};
export class VerifyBusyError extends Error {
  constructor() { super("Die Prüfung ist gerade ausgelastet. Bitte versuche es in einer Minute erneut."); }
}
/** Reserviert einen Prüfplatz, bevor die Datei vollständig gelesen wird. */
export async function withVerifySlot<T>(scope: "public" | "internal", key: string | null, fn: () => Promise<T>): Promise<T> {
  const release = verifySlots[scope].tryAcquire(key ?? undefined);
  if (!release) throw new VerifyBusyError();
  try { return await fn(); } finally { release(); }
}

/** Nur PDFs werden geprüft: Dateien ohne PDF-Kopf in den ersten Bytes sind nie bekannt. */
export function looksLikePdf(head: Uint8Array): boolean {
  return uploadContentError(head, "application/pdf") == null;
}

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

/**
 * Als Bescheid gilt nur der jeweils letzte Prüfsummen-Eintrag eines noch vorhandenen
 * Bescheid-Anhangs: Ein unsignierter Entwurf nach der Signatur oder ein vor der Sperre
 * ersetzter Bescheid ist kein gültiger Bescheid mehr und verrät auch keine Antragsnummer.
 */
const currentDecisionHash = and(
  sql`exists (select 1 from attachments live where live.id = ${decisionHashes.attachmentId} and live.card_id = ${decisionHashes.cardId} and live.kind = 'decision')`,
  sql`not exists (select 1 from decision_hashes newer where newer.attachment_id = ${decisionHashes.attachmentId} and newer.id > ${decisionHashes.id})`,
);

/** Lange Prüfungen geben die Ereignisschleife regelmäßig frei (höchstens 25 MB je Datei). */
const HASH_SLICE_BYTES = 1024 * 1024;
const yieldToEventLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Mögliche Längen eines enthaltenen bekannten Dokuments: Ein gespeichertes PDF endet mit
 * einer zeilenbegrenzten `%%EOF`-Markierung (optional gefolgt von höchstens zwei Zeilenendezeichen).
 * Statt jede bekannte Länge zu prüfen, werden nur zeilenbegrenzte `%%EOF`-Stellen betrachtet —
 * bis zur Hälfte von vorn und bis zur Hälfte von hinten (höchstens MAX_EOF_BOUNDARIES), sodass
 * weder eingebettete `%%EOF`-Strings (z. B. in URLs) noch angehängtes Padding das echte Ende verdrängen.
 */
const MAX_EOF_BOUNDARIES = 256;
const HALF_EOF_BOUNDARIES = MAX_EOF_BOUNDARIES / 2;
const EOF_MARKER = Buffer.from("%%EOF");
const isEol = (byte: number) => byte === 0x0a || byte === 0x0d;
const isLineDelimitedEof = (bytes: Buffer, at: number): boolean => {
  const after = at + EOF_MARKER.length;
  return (at === 0 || isEol(bytes[at - 1])) && (after === bytes.length || isEol(bytes[after]));
};
export function eofBoundaries(bytes: Buffer): number[] {
  const result = new Set<number>();
  const record = (at: number) => {
    let end = at + EOF_MARKER.length;
    result.add(end);
    for (let i = 0; i < 2 && end < bytes.length && isEol(bytes[end]); i++) result.add(++end);
  };
  let foundBack = 0;
  for (let pos = bytes.length - EOF_MARKER.length; pos >= 0 && foundBack < HALF_EOF_BOUNDARIES; ) {
    const at = bytes.lastIndexOf(EOF_MARKER, pos);
    if (at < 0) break;
    if (isLineDelimitedEof(bytes, at)) {
      foundBack++;
      record(at);
    }
    pos = at - 1;
  }
  let foundFwd = 0;
  for (let pos = 0; pos <= bytes.length - EOF_MARKER.length && foundFwd < HALF_EOF_BOUNDARIES; ) {
    const at = bytes.indexOf(EOF_MARKER, pos);
    if (at < 0) break;
    if (isLineDelimitedEof(bytes, at)) {
      foundFwd++;
      record(at);
    }
    pos = at + 1;
  }
  // Nur echte Präfixe: Die Datei muss nach dem bekannten Dokument noch etwas enthalten.
  return [...result].filter((length) => length < bytes.length);
}

/** Antragsnummer nur, wenn das Kartenfeld am Board sichtbar ist (auch öffentlich bei der Prüfung). */
async function shownNumber(boardId: number, number: string | null): Promise<string | null> {
  return number == null ? null : visibleCardNumber(number, await getVisibleFieldKeys(boardId));
}

/**
 * Erwartete SHA-256-Prüfsumme für gesiegelte Antrags-PDFs und Bescheide.
 * Liefert `"none"` für gewöhnliche Anhänge, `"invalid"` bei fehlender/ungültiger Referenz (fail closed).
 */
export async function expectedApplicationPdfSha256(attachmentId: number): Promise<string | "none" | "invalid"> {
  const [version] = await db.select({ sha: applicationVersions.pdfSha256 }).from(applicationVersions).where(eq(applicationVersions.pdfAttachmentId, attachmentId)).limit(1);
  if (version) return version.sha || "invalid";
  const [attachment] = await db.select({ kind: attachments.kind }).from(attachments).where(eq(attachments.id, attachmentId));
  if (!attachment) return "invalid";
  if (attachment.kind !== "decision") return "none";
  const [latest] = await db.select({ sha: decisionHashes.sha256 }).from(decisionHashes).where(eq(decisionHashes.attachmentId, attachmentId)).orderBy(desc(decisionHashes.id)).limit(1);
  // Jeder echte Bescheid erhält seine Prüfsumme in der Transaktion, die ihn anlegt oder
  // signiert. Ein Bescheid ohne Prüfsumme stammt nicht aus diesem Ablauf.
  return latest?.sha || "invalid";
}

/** Download-Schutz: weicht eine gespeicherte Datei von ihrer Prüfsumme ab, wird sie nicht ausgeliefert. */
export async function verifyStoredApplicationPdf(attachmentId: number, bytes: Buffer): Promise<boolean> {
  const expected = await expectedApplicationPdfSha256(attachmentId);
  if (expected === "none") return true;
  if (expected === "invalid") return false;
  return sha(bytes) === expected;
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
  if (!bytes.length || bytes.length > MAX_VERIFY_BYTES || !looksLikePdf(bytes)) return { status: "unknown" };
  const digest = sha(bytes);
  const versions = await db.select({ id: applicationVersions.id, cardId: applicationVersions.cardId, version: applicationVersions.version, submittedAt: applicationVersions.submittedAt, supersededAt: applicationVersions.supersededAt, boardId: cards.boardId, number: cards.number, withdrawnAt: cards.withdrawnAt, sealCompromisedAt: sealCertificates.compromisedAt })
    .from(applicationVersions).innerJoin(cards, and(activeRows.cards, eq(cards.id, applicationVersions.cardId))).leftJoin(sealCertificates, eq(sealCertificates.id, applicationVersions.sealCertificateId)).where(eq(applicationVersions.pdfSha256, digest)).limit(1);
  if (versions[0]) {
    const row = versions[0];
    return { status: "application", number: await shownNumber(row.boardId, row.number), version: row.version, submittedAt: row.submittedAt, current: row.supersededAt == null, withdrawn: row.withdrawnAt != null, cardId: row.cardId, sealCompromisedAt: row.sealCompromisedAt ?? null };
  }
  const decisions = await db.select({ cardId: decisionHashes.cardId, attachmentId: decisionHashes.attachmentId, recordedAt: decisionHashes.recordedAt, boardId: cards.boardId, number: cards.number, decision: cards.applicationDecision, lockedAt: cards.lockedAt })
    .from(decisionHashes).innerJoin(cards, and(activeRows.cards, eq(cards.id, decisionHashes.cardId))).where(and(eq(decisionHashes.sha256, digest), currentDecisionHash)).orderBy(desc(decisionHashes.id));
  for (const row of decisions) {
    if (row.lockedAt || await canSeeUnlockedDecision(row.cardId)) return { status: "decision", number: await shownNumber(row.boardId, row.number), decision: row.decision, recordedAt: row.recordedAt, cardId: row.cardId };
  }
  // Verändert: Die Datei beginnt mit einem bekannten Dokument, wurde danach aber ergänzt.
  // Nur Dokumente, deren Länge auf ein `%%EOF` der Datei fällt: begrenzt Abfrage und Hash-Arbeit
  // unabhängig von der Zahl gespeicherter Dokumente.
  const boundaries = eofBoundaries(bytes);
  if (!boundaries.length) return { status: "unknown" };
  const candidates = await db.select({ cardId: applicationVersions.cardId, version: applicationVersions.version, length: applicationVersions.pdfLength, sha: applicationVersions.pdfSha256, boardId: cards.boardId, number: cards.number })
    .from(applicationVersions).innerJoin(cards, and(activeRows.cards, eq(cards.id, applicationVersions.cardId))).where(and(lte(applicationVersions.pdfLength, bytes.length - 1), inArray(applicationVersions.pdfLength, boundaries)));
  const decisionCandidates = await db.select({ cardId: decisionHashes.cardId, length: decisionHashes.length, sha: decisionHashes.sha256, boardId: cards.boardId, number: cards.number, lockedAt: cards.lockedAt })
    .from(decisionHashes).innerJoin(cards, and(activeRows.cards, eq(cards.id, decisionHashes.cardId))).where(and(lte(decisionHashes.length, bytes.length - 1), inArray(decisionHashes.length, boundaries), currentDecisionHash));
  const lengths = [...new Set([...candidates.map((row) => row.length ?? 0), ...decisionCandidates.map((row) => row.length)])].filter((length) => length > 0).sort((a, b) => a - b);
  if (!lengths.length) return { status: "unknown" };
  // Ein durchlaufender Hash mit Kopien je Länge: linearer Aufwand über die Datei,
  // in Scheiben, damit eine große Prüfung andere Anfragen nicht blockiert.
  const hash = createHash("sha256");
  let offset = 0;
  let sinceYield = 0;
  const prefixes = new Map<number, string>();
  for (const [index, length] of lengths.entries()) {
    // Auch viele Kandidaten derselben Größenordnung geben die Ereignisschleife frei.
    if (index > 0 && index % 50 === 0) await yieldToEventLoop();
    while (offset < length) {
      const end = Math.min(length, offset + HASH_SLICE_BYTES);
      hash.update(bytes.subarray(offset, end));
      sinceYield += end - offset;
      offset = end;
      if (sinceYield >= HASH_SLICE_BYTES) { sinceYield = 0; await yieldToEventLoop(); }
    }
    prefixes.set(length, hash.copy().digest("hex"));
  }
  const modified = candidates.find((row) => row.length != null && prefixes.get(row.length) === row.sha);
  if (modified) return { status: "modified", kind: "application", number: await shownNumber(modified.boardId, modified.number), version: modified.version, cardId: modified.cardId };
  for (const row of decisionCandidates) {
    if (prefixes.get(row.length) !== row.sha) continue;
    if (row.lockedAt || await canSeeUnlockedDecision(row.cardId)) return { status: "modified", kind: "decision", number: await shownNumber(row.boardId, row.number), version: null, cardId: row.cardId };
  }
  return { status: "unknown" };
}

