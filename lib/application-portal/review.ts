// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Interne Bearbeitung eingereichter Anträge (docs/ANTRAGSPORTAL_PLAN.md, Phasen 6–7):
// genehmigte Beträge je Position, Antragsbescheid (Annahme/Ablehnung) und die
// Voraussetzungen der Kartensperre.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PDFDocument } from "pdf-lib";
import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  applicationItems, applicationReplacements, applicationVersions, attachments, cardActivity, cards, decisionHashes, sealCertificates,
  type Board, type Card, type User,
} from "@/lib/db/schema";
import { canAccessBoard, canEditBoard, getBoardById, lockLiveBoardWriter } from "@/lib/authz";
import { absPath, deleteStoredFile, saveAntragBuffer } from "@/lib/attachments";
import { activeRows } from "@/lib/trash-visibility";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";
import { hasCompletedSignature } from "@/lib/pdf-incremental";
import { getReceiptBranding } from "@/lib/receipt-branding";
import { renderDecisionPdf } from "@/lib/application-portal/pdf";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, userActor } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
import { cardVersions, currentVersion, decisionFingerprint, itemTotals, versionItems, versionPayload } from "@/lib/application-portal/versions";
import { itemPlanTitleCodes, itemPlanTitles } from "@/lib/application-portal/item-plan-db";

/** Der Annahmebescheid nennt die eingeplanten Haushaltstitel; die Ablehnung nicht. */
const decisionTitles = (decision: string, cardId: number, reader: Reader) => decision === "approved" ? itemPlanTitleCodes(cardId, reader) : Promise.resolve(new Map<number, string>());

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;
export class ReviewError extends Error {}

export async function isPortalApplicationPdf(attachmentId: number, reader: Reader = db): Promise<boolean> {
  const [row] = await reader.select({ id: applicationVersions.id }).from(applicationVersions).where(eq(applicationVersions.pdfAttachmentId, attachmentId)).limit(1);
  return !!row;
}

export async function recordDecisionHash(cardId: number, attachmentId: number, bytes: Buffer, writer: Pick<typeof db, "insert"> = db) {
  await writer.insert(decisionHashes).values({ cardId, attachmentId, sha256: createHash("sha256").update(bytes).digest("hex"), length: bytes.length });
}

async function decisionAttachment(cardId: number, reader: Reader = db) {
  const [row] = await reader.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, "decision")));
  return row ?? null;
}

/** Enthält das PDF eine vollzogene, verknüpfte Signatur? Fehlerhafte PDFs gelten als nicht signiert. */
export async function pdfBytesSigned(bytes: Uint8Array): Promise<boolean> {
  try { return hasCompletedSignature(await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false }), bytes.length); }
  catch { return false; }
}

async function pdfSigned(path: string): Promise<boolean> {
  try { return await pdfBytesSigned(await readFile(absPath(path))); }
  catch { return false; }
}

/** Ist der Bescheid veraltet (andere Entscheidung, Fassung, Beträge, Haushaltstitel, Titel/Nummer oder Feldsichtbarkeit)? */
export async function decisionStale(
  card: Pick<Card, "id" | "boardId" | "number" | "title" | "applicationDecision" | "decisionDataHash" | "applicantNote">,
  reader: Reader = db,
): Promise<boolean> {
  if (!card.applicationDecision || !card.decisionDataHash) return false;
  const version = await currentVersion(card.id, reader);
  if (!version) return false;
  const items = await versionItems(version.id, reader);
  const visible = await getVisibleFieldKeys(card.boardId, reader);
  return decisionFingerprint({
    decision: card.applicationDecision,
    versionId: version.id,
    items,
    applicantNote: visible.has("applicant_note") ? card.applicantNote : null,
    titles: await decisionTitles(card.applicationDecision, card.id, reader),
    number: visibleCardNumber(card.number, visible),
    title: card.title,
    annexAVisible: visible.has("annex_a"),
    applicantVisible: visible.has("applicant"),
  }) !== card.decisionDataHash;
}

export type ReviewData = Awaited<ReturnType<typeof loadReview>>;

/**
 * Alles, was die Kartenansicht für einen Portal-Antrag braucht. Verknüpfte Ersatzanträge
 * erscheinen nur, wenn die Person deren Board lesen darf (sie können auf einem anderen
 * Board liegen).
 */
export async function loadReview(user: User, card: Omit<Card, "token">) {
  const version = await currentVersion(card.id);
  if (!version) return null;
  const items = await versionItems(version.id);
  const versions = await cardVersions(card.id);
  const payload = versionPayload(version);
  const pdfIds = versions.map((row) => row.pdfAttachmentId).filter((id): id is number => id != null);
  const pdfs = pdfIds.length ? await db.select({ id: attachments.id, filename: attachments.filename, kind: attachments.kind }).from(attachments).where(inArray(attachments.id, pdfIds)) : [];
  const certificateIds = versions.map((row) => row.sealCertificateId).filter((id): id is number => id != null);
  const certificates = certificateIds.length ? await db.select({ id: sealCertificates.id, subject: sealCertificates.subject, fingerprint: sealCertificates.fingerprintSha256, compromisedAt: sealCertificates.compromisedAt }).from(sealCertificates).where(inArray(sealCertificates.id, certificateIds)) : [];
  const sealInfo = (id: number | null) => { const cert = certificates.find((row) => row.id === id); return cert ? { ...cert, compromisedAt: cert.compromisedAt?.toISOString() ?? null } : null; };
  const decision = await decisionAttachment(card.id);
  const replacements = await db.select({ oldCardId: applicationReplacements.oldCardId, newCardId: applicationReplacements.newCardId }).from(applicationReplacements)
    .where(or(eq(applicationReplacements.oldCardId, card.id), eq(applicationReplacements.newCardId, card.id)));
  const linkedIds = replacements.map((row) => row.oldCardId === card.id ? row.newCardId : row.oldCardId);
  const linkedRows = linkedIds.length ? await db.select({ id: cards.id, number: cards.number, title: cards.title, boardId: cards.boardId }).from(cards).where(and(activeRows.cards, inArray(cards.id, linkedIds))) : [];
  const linked: { id: number; number: string | null; title: string }[] = [];
  for (const row of linkedRows) {
    const linkedBoard = row.boardId === card.boardId ? true : await getBoardById(row.boardId).then((board) => !!board && canAccessBoard(user, board));
    if (linkedBoard) linked.push({ id: row.id, number: (await getVisibleFieldKeys(row.boardId)).has("number") ? row.number : null, title: row.title });
  }
  return {
    version: { id: version.id, number: version.version, submittedAt: version.submittedAt, pdfState: version.pdfState, pdfSha256: version.pdfSha256 },
    payload, items, totals: itemTotals(items),
    versions: versions.map((row) => ({ id: row.id, number: row.version, submittedAt: row.submittedAt, supersededAt: row.supersededAt, pdfState: row.pdfState, pdf: pdfs.find((pdf) => pdf.id === row.pdfAttachmentId) ?? null, seal: sealInfo(row.sealCertificateId) })),
    decision: decision ? { id: decision.id, filename: decision.filename, mime: decision.mime, signed: await pdfSigned(decision.path), stale: !card.lockedAt && await decisionStale(card) } : null,
    replacedBy: replacements.filter((row) => row.oldCardId === card.id).map((row) => linked.find((entry) => entry.id === row.newCardId)).filter(Boolean),
    replaces: replacements.filter((row) => row.newCardId === card.id).map((row) => linked.find((entry) => entry.id === row.oldCardId)).filter(Boolean),
  };
}

/** Einheitlich für fehlende und fremde Karten: Die Meldung verrät nicht, ob es die Karte gibt. */
const NO_WRITE_ACCESS = "Kein Schreibzugriff auf dieses Antragsboard.";

/**
 * Sperrt die Karte und liest Person und Board in der Transaktion live (lockLiveBoardWriter):
 * Eine Deaktivierung, Herabstufung oder entzogene Freigabe während langsamer Vorarbeit
 * (Bescheid rendern) wird nicht mit dem Sitzungsstand der Anfrage überholt.
 */
async function editableCard(user: User, cardId: number, tx: Tx, expectedBoardId?: number): Promise<{ card: Card; board: Board }> {
  const [card] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId))).for("update");
  if (!card) throw new ReviewError(NO_WRITE_ACCESS);
  const live = await lockLiveBoardWriter(tx, user.id, card.boardId, expectedBoardId, user.sessionVersion);
  const board = live?.board;
  if (!board || !board.isApplicationBoard || board.inventoryBoardId != null) throw new ReviewError(NO_WRITE_ACCESS);
  if (card.lockedAt) throw new ReviewError("Diese Karte ist dauerhaft gesperrt.");
  if (card.withdrawnAt) throw new ReviewError("Der Antrag wurde zurückgezogen.");
  return { card, board };
}

/** Genehmigten Betrag einer Position der aktuellen Fassung setzen (leer = noch offen). */
export async function setApprovedAmount(user: User, cardId: number, itemId: number, cents: number | null) {
  if (cents != null && (!Number.isSafeInteger(cents) || cents < 0 || cents > 100_000_000)) throw new ReviewError("Bitte einen Betrag zwischen 0 € und 1.000.000 € eingeben.");
  return db.transaction(async (tx) => {
    await editableCard(user, cardId, tx);
    const version = await currentVersion(cardId, tx);
    if (!version) throw new ReviewError("Für diese Karte gibt es keinen Antrag aus dem Antragsportal.");
    const [item] = await tx.update(applicationItems).set({ approvedCents: cents }).where(and(eq(applicationItems.id, itemId), eq(applicationItems.versionId, version.id))).returning();
    if (!item) throw new ReviewError("Die Position gehört nicht zur aktuellen Fassung. Bitte neu laden.");
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, cardId));
    return itemTotals(await versionItems(version.id, tx));
  });
}

/** „Alle beantragten Beträge übernehmen“: leere Felder immer, befüllte nur mit overwrite. */
export async function fillApprovedAmounts(user: User, cardId: number, overwrite: boolean) {
  return db.transaction(async (tx) => {
    const { card } = await editableCard(user, cardId, tx);
    const version = await currentVersion(cardId, tx);
    if (!version) throw new ReviewError("Für diese Karte gibt es keinen Antrag aus dem Antragsportal.");
    const items = await versionItems(version.id, tx);
    let changed = 0;
    for (const item of items) {
      if (item.approvedCents != null && !overwrite) continue;
      if (item.approvedCents === item.requestedCents) continue;
      await tx.update(applicationItems).set({ approvedCents: item.requestedCents }).where(eq(applicationItems.id, item.id));
      changed++;
    }
    if (changed) {
      await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, card.id));
      await tx.insert(cardActivity).values({ cardId, userId: user.id, type: "approved_amounts", detail: `Beantragte Beträge als genehmigt übernommen (${changed} Position(en))` });
    }
    return { changed };
  });
}

export async function markAmendmentSeen(user: User, cardId: number) {
  await db.transaction(async (tx) => {
    const [card] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId))).for("update");
    if (!card) throw new ReviewError(NO_WRITE_ACCESS);
    const live = await lockLiveBoardWriter(tx, user.id, card.boardId, undefined, user.sessionVersion);
    if (!live || !live.board.isApplicationBoard || live.board.inventoryBoardId != null) throw new ReviewError(NO_WRITE_ACCESS);
    await tx.update(cards).set({ amendmentSeenAt: new Date() }).where(eq(cards.id, cardId));
  });
}

export function decisionFileName(number: string | null, decision: "approved" | "rejected") {
  return `${number ? `${number}_` : ""}${decision === "approved" ? "Antragsannahme" : "Antragsablehnung"}.pdf`;
}

/**
 * Antragsbescheid erzeugen. Ein vorhandener Bescheid wird nur mit `replace`
 * ersetzt; die alte Datei wird endgültig gelöscht (sie lässt sich jederzeit neu erzeugen).
 */
export async function generateDecision(user: User, cardId: number, decision: "approved" | "rejected", replace: boolean) {
  if (decision !== "approved" && decision !== "rejected") throw new ReviewError("Ungültige Entscheidung.");
  if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647) throw new ReviewError(NO_WRITE_ACCESS);
  const [preview] = await db.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  if (!preview) throw new ReviewError(NO_WRITE_ACCESS);
  // Berechtigung vor dem Rendern: sonst könnten Personen ohne Schreibzugriff Chromium
  // auslösen und an den Meldungen den Stand fremder Anträge ablesen.
  const previewBoard = await getBoardById(preview.boardId);
  if (!previewBoard || !previewBoard.isApplicationBoard || previewBoard.inventoryBoardId != null || !(await canEditBoard(user, previewBoard))) throw new ReviewError(NO_WRITE_ACCESS);
  if (preview.lockedAt) throw new ReviewError("Diese Karte ist dauerhaft gesperrt.");
  const version = await currentVersion(cardId);
  if (!version) throw new ReviewError("Für diese Karte gibt es keinen Antrag aus dem Antragsportal.");
  if (preview.withdrawnAt) throw new ReviewError("Der Antrag wurde zurückgezogen.");
  const items = await versionItems(version.id);
  if (decision === "approved" && items.some((item) => item.approvedCents == null)) throw new ReviewError("Bitte zuerst für alle Positionen einen genehmigten Betrag eintragen (0 € = nicht genehmigt).");
  const payload = versionPayload(version);
  const decidedAt = new Date();
  const titles = decision === "approved" ? await itemPlanTitles(cardId) : new Map<number, { code: string; label: string }>();
  // Der Bescheid ist nach der Sperre über den Status-Link abrufbar: ausgeblendete Felder bleiben draußen.
  const fieldKeys = await getVisibleFieldKeys(previewBoard.id);
  const number = visibleCardNumber(preview.number, fieldKeys);
  const annexAVisible = fieldKeys.has("annex_a");
  const applicantVisible = fieldKeys.has("applicant");
  const visibleApplicantNote = fieldKeys.has("applicant_note") ? preview.applicantNote : null;
  const bytes = Buffer.from(await renderDecisionPdf({
    decision, number, title: preview.title, applicant: applicantVisible ? payload.applicant.name : "—", decidedAt,
    items: items.map((item) => ({
      position: item.position, annex: item.annex, label: item.label,
      productName: item.annex === "A" && !annexAVisible ? null : item.productName,
      requestedCents: item.requestedCents, approvedCents: item.approvedCents, productUrl: item.productUrl, offers: item.offers, offerReason: item.offerReason, budgetTitle: titles.get(item.id)?.label ?? null,
    })),
    applicantNote: visibleApplicantNote, branding: await getReceiptBranding(payload.locationId != null ? { kind: "location", id: payload.locationId } : undefined),
  }));
  const saved = await saveAntragBuffer(cardId, decisionFileName(number, decision), bytes, "application/pdf");
  // Prüfsumme eines zu ersetzenden Bescheids außerhalb der Kartensperre ermitteln.
  const previous = await decisionAttachment(cardId);
  const hashes = previous ? await prehashStoredFiles([{ fileTable: "attachments", fileId: previous.id, path: previous.path }]) : undefined;
  let removedPath: string | null = null;
  try {
    await db.transaction(async (tx) => {
      const { card, board } = await editableCard(user, cardId, tx, previewBoard.id);
      // Der gerenderte Bescheid enthält Nummer, Titel, Antragsteller, Anlage A und Hinweis: Haben sich
      // diese oder ihre Sichtbarkeit inzwischen geändert, gilt das PDF nicht (ausgeblendete Felder bleiben draußen).
      const liveKeys = await getVisibleFieldKeys(board.id, tx);
      if (
        visibleCardNumber(card.number, liveKeys) !== number
        || card.title !== preview.title
        || liveKeys.has("applicant_note") !== fieldKeys.has("applicant_note")
        || liveKeys.has("annex_a") !== annexAVisible
        || liveKeys.has("applicant") !== applicantVisible
      )
        throw new ReviewError("Die Karte oder ihre sichtbaren Felder haben sich gerade geändert. Bitte erneut erzeugen.");
      const fresh = await currentVersion(cardId, tx);
      if (!fresh || fresh.id !== version.id) throw new ReviewError("Inzwischen ist eine neue Fassung eingegangen. Bitte neu laden.");
      const freshItems = await versionItems(version.id, tx);
      const freshTitles = await decisionTitles(decision, cardId, tx);
      if (freshItems.some((item, index) => item.approvedCents !== items[index]?.approvedCents || (freshTitles.get(item.id) ?? null) !== (titles.get(item.id)?.code ?? null)) || card.applicantNote !== preview.applicantNote) throw new ReviewError("Die genehmigten Beträge, Haushaltstitel oder der Hinweis haben sich gerade geändert. Bitte erneut erzeugen.");
      const existing = await decisionAttachment(cardId, tx);
      if (existing && !replace) throw new ReviewError("Es gibt bereits einen Bescheid. Bitte das Ersetzen bestätigen.");
      const before = existing ? { fileId: existing.id, filename: existing.filename, size: existing.size, mime: existing.mime, sha256: await knownFileSha(tx, "attachments", existing.id, existing.path, hashes), finallyDeleted: true } : null;
      if (existing) { await tx.delete(attachments).where(eq(attachments.id, existing.id)); removedPath = existing.path; }
      const [attachment] = await tx.insert(attachments).values({ cardId, kind: "decision", filename: saved.filename, path: saved.relPath, mime: "application/pdf", size: saved.size, uploadedBy: user.id }).returning();
      await logFileEvent(tx, { ...cardFileFields(attachment), action: before ? "decision_replace" : "decision_create", actor: userActor(user.id), sha256: saved.sha256,
        details: { source: "web", decision, ...(before ? { before } : {}) } });
      await recordDecisionHash(cardId, attachment.id, bytes, tx);
      await tx.update(cards).set({
        applicationDecision: decision,
        decidedAt,
        decidedBy: user.id,
        decisionDataHash: decisionFingerprint({
          decision,
          versionId: version.id,
          items: freshItems,
          applicantNote: liveKeys.has("applicant_note") ? card.applicantNote : null,
          titles: freshTitles,
          number,
          title: card.title,
          annexAVisible,
          applicantVisible,
        }),
        updatedAt: decidedAt,
      }).where(eq(cards.id, cardId));
      await tx.insert(cardActivity).values({ cardId, userId: user.id, type: "decision", detail: existing ? `Antragsbescheid ersetzt: ${decision === "approved" ? "Antragsannahme" : "Antragsablehnung"} – ${describeCardFile(attachment)} (bisheriger Bescheid ${existing.filename} endgültig gelöscht)` : `Antragsbescheid erzeugt: ${decision === "approved" ? "Antragsannahme" : "Antragsablehnung"} – ${describeCardFile(attachment)}` });
    });
  } catch (error) { await deleteStoredFile(saved.relPath); throw error; }
  if (removedPath) await deleteStoredFile(removedPath);
}

export type LockGate = { blocking: string[]; unsigned: boolean };

/**
 * Voraussetzungen der Kartensperre für Portal-Anträge (aktueller Bescheid, fertiges PDF).
 * `checkSignature: false` liest keine Datei (für die erneute Prüfung unter Sperren; der
 * Aufrufer stellt sicher, dass es derselbe, bereits außerhalb geprüfte Bescheid ist).
 */
export async function portalLockGate(card: Pick<Card, "id" | "boardId" | "number" | "title" | "applicationDecision" | "decisionDataHash" | "applicantNote" | "withdrawnAt">, reader: Reader = db, options: { checkSignature?: boolean } = {}): Promise<LockGate | null> {
  const version = await currentVersion(card.id, reader);
  if (!version) return null;
  const blocking: string[] = [];
  // Ein zurückgezogener Antrag wird nicht mehr entschieden: kein Bescheid, keine Auszahlung.
  if (card.withdrawnAt) blocking.push("Der Antrag wurde zurückgezogen und kann nicht mehr gesperrt werden. Bitte in die Spalte „Zurückgezogen“ verschieben.");
  if (version.pdfState !== "ready") blocking.push("Das Antrags-PDF wird noch erzeugt. Bitte kurz warten.");
  const decision = await decisionAttachment(card.id, reader);
  if (!decision) blocking.push("Bitte zuerst den Antragsbescheid erzeugen (Antrag annehmen oder ablehnen).");
  else if (await decisionStale(card, reader)) blocking.push("Der Antragsbescheid ist veraltet. Bitte neu erzeugen.");
  const checkSignature = options.checkSignature ?? true;
  return { blocking, unsigned: !!decision && checkSignature && !(await pdfSigned(decision.path)) };
}

/** Bei der Sperre: endgültige Prüfsumme des Bescheids festhalten (Prüffunktion). */
export async function recordFinalDecisionHash(tx: Tx, cardId: number) {
  const decision = await decisionAttachment(cardId, tx);
  if (!decision) return;
  const bytes = await readFile(absPath(decision.path));
  await recordDecisionHash(cardId, decision.id, bytes, tx);
}

