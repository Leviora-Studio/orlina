// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Verbindliche Einreichung eines Entwurfs (docs/ANTRAGSPORTAL_PLAN.md, Phasen 5 und 8):
// neuer Antrag, neue Fassung (Änderung) oder neuer Antrag mit Rückzug des alten
// (Neu stellen). Dateien werden vor der Transaktion geschrieben, das PDF nach dem Commit.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, eq, max, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  applicationDrafts, applicationFormModules, applicationItems, cardBudgetPlans, type ApplicationItem, applicationPdfJobs, applicationReplacements, applicationVersions, attachments, boards, cardActivity, cards, locations,
  type ApplicationDraft, type Board, type Card,
} from "@/lib/db/schema";
import { absPath, deleteStoredFile, saveAntragBuffer, slotFileName } from "@/lib/attachments";
import { assignCardNumberTx } from "@/lib/numbering";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";
import { generateToken, isTokenConflict } from "@/lib/token";
import { queueConfirmation } from "@/lib/email";
import { activeRows } from "@/lib/trash-visibility";
import { stageAttachmentTrash } from "@/lib/attachment-trash";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, PUBLIC_ACTOR } from "@/lib/file-audit";
import { applyTriggerAssignments } from "@/lib/trigger-assignments";
import { amendmentStatusIds, applicationRoleIssues, isPublicFinalStatus, loadRoleStatuses } from "@/lib/application-board-roles";
import { DraftError, deleteDraft, draftLocations, requireDraft } from "@/lib/application-portal/drafts";
import { MAX_VERSIONS, blockingIssues, declarationParagraphs, normalizeDraft, offersRequired, sanitizeDraftForSubmission, totals, type DraftData } from "@/lib/application-portal/model";
import { getApplicationSettings, listPortalLocations, type PortalLocation } from "@/lib/application-portal/settings";
import { processApplicationPdf } from "@/lib/application-portal/jobs";
import { withPublicPdfPriority } from "@/lib/pdf-render/chromium";
import { renderApplicationPdf } from "@/lib/application-portal/pdf";
import { getReceiptBranding } from "@/lib/receipt-branding";
import { publicBaseUrl } from "@/lib/public-api";
import { currentVersion, versionItems } from "@/lib/application-portal/versions";
import { carryOverAllocations } from "@/lib/application-portal/item-plan";
import { carryOverReceiptItemsTx } from "@/lib/application-portal/receipt-items";
import { assertWithdrawalAllowedTx, withdrawCardTx } from "@/lib/application-portal/withdrawal";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class SubmissionError extends Error {}

/** Fingerabdruck des Entwurfsstands: Vorschau und Einreichung müssen übereinstimmen. */
export function draftDataHash(data: DraftData, locationId: number | null, studentCardSha: string | null): string {
  return createHash("sha256").update(JSON.stringify({ v: 1, locationId, studentCardSha, data: normalizeDraft(data) })).digest("hex");
}

export type DraftState = {
  draft: ApplicationDraft;
  data: DraftData;
  location: PortalLocation | null;
  locations: PortalLocation[];
  issues: ReturnType<typeof blockingIssues>;
  hash: string;
};

/** Entwurf samt Standort und Prüfung laden (Assistent, Vorschau, Einreichung). */
export async function draftState(token: string): Promise<DraftState> {
  const draft = await requireDraft(token);
  const data = normalizeDraft(draft.data);
  const locations = await draftLocations(draft);
  const location = locations.find((row) => row.id === draft.locationId) ?? null;
  const issues = blockingIssues(data, { hasStudentCard: !!draft.studentCardPath, locationValid: !!location, thresholdCents: location?.thresholdCents ?? 3000 });
  return { draft, data, location, locations, issues, hash: draftDataHash(data, draft.locationId, draft.studentCardSha256) };
}

/** Vorschau des Antrags-PDFs (Wasserzeichen „Entwurf“), nur bei vollständigem Entwurf. */
export async function previewDraftPdf(token: string): Promise<Uint8Array> {
  const state = await draftState(token);
  if (state.issues.length) throw new SubmissionError("Bitte zuerst alle Angaben vervollständigen.");
  const settings = await getApplicationSettings();
  // Unveränderter Entwurf (gleicher Daten-Hash und Erklärungstext): zwischengespeicherte
  // Vorschau ausliefern statt erneut Chromium zu belegen.
  const cacheKey = `${state.draft.id}:${state.hash}:${settings.declarationVersion}`;
  const cached = previewCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) return cached.pdf;
  const pdf = await renderPreview(state, settings);
  previewCache.delete(cacheKey);
  previewCache.set(cacheKey, { pdf, expires: Date.now() + PREVIEW_CACHE_MS });
  while (previewCache.size > PREVIEW_CACHE_MAX) previewCache.delete(previewCache.keys().next().value!);
  return pdf;
}

const PREVIEW_CACHE_MS = 5 * 60_000;
const PREVIEW_CACHE_MAX = 32;
const previewCache = new Map<string, { pdf: Uint8Array; expires: number }>();

async function renderPreview(state: DraftState, settings: Awaited<ReturnType<typeof getApplicationSettings>>): Promise<Uint8Array> {
  const data = state.data, hasReceipts = data.items.some((item) => !item.invoice);
  const hideStudentCard = state.draft.mode === "amendment" && state.draft.sourceCardId != null && state.location != null && !(await getVisibleFieldKeys(state.location.boardId)).has("student_card");
  return renderApplicationPdf({
    preview: true, number: null, version: 1, submittedAt: null, locationName: state.location?.name ?? "",
    applicant: data.applicant, event: { ...data.event, participants: data.event.participants ?? 0 },
    items: pdfItems(data, state.location?.thresholdCents ?? 3000), payee: hasReceipts ? data.payee : null,
    declaration: declarationParagraphs(settings.declarationText, hasReceipts), declarationVersion: settings.declarationVersion,
    studentCard: !hideStudentCard && state.draft.studentCardName && state.draft.studentCardSha256 ? { name: state.draft.studentCardName, sha256: state.draft.studentCardSha256 } : null,
    sealFingerprint: null, verifyUrl: `${publicBaseUrl()}/antragssiegel`, supersedes: null,
    branding: await getReceiptBranding(state.location ? { kind: "location", id: state.location.id } : undefined),
  });
}

/**
 * Positionen für PDF und Fassung. Vergleichsangebote und deren Begründung zählen nur, wo
 * sie verlangt (und damit geprüft und im Assistenten sichtbar) sind; unterhalb der
 * Schwelle liegengebliebene Angaben werden nicht übernommen.
 */
function pdfItems(data: DraftData, thresholdCents: number) {
  return data.items.map((item, position) => {
    const withOffers = offersRequired(item, thresholdCents);
    return {
      position, annex: item.invoice ? "A" as const : "B" as const, label: item.label.trim(), productName: item.invoice && item.productName.trim() ? item.productName.trim() : null,
      requestedCents: item.amountCents ?? 0, productUrl: item.invoice ? item.productUrl : null,
      offers: withOffers ? item.offers.slice(0, 2).filter((offer) => offer.url && offer.priceCents != null).map((offer) => ({ url: offer.url, priceCents: offer.priceCents! })) : [],
      offerReason: withOffers && item.offerReason.trim() ? item.offerReason.trim() : null,
    };
  });
}

function payloadFor(data: DraftData, location: PortalLocation, draft: ApplicationDraft) {
  const hasReceipts = data.items.some((item) => !item.invoice);
  return {
    locationId: location.id, locationName: location.name,
    applicant: { name: data.applicant.name.trim(), email: data.applicant.email.trim() },
    event: { ...data.event, title: data.event.title.trim(), place: data.event.place.trim(), description: data.event.description.trim() },
    payee: hasReceipts ? { holder: data.payee.holder.trim(), iban: data.payee.iban, bank: data.payee.bank.trim(), reason: data.payee.reason.trim() } : null,
    studentCard: draft.studentCardName && draft.studentCardSha256 ? { name: draft.studentCardName, sha256: draft.studentCardSha256 } : null,
  };
}

async function insertVersionTx(tx: Tx, cardId: number, version: number, data: DraftData, location: PortalLocation, draft: ApplicationDraft, settings: { declarationText: string; declarationVersion: number }, hash: string) {
  const [row] = await tx.insert(applicationVersions).values({
    cardId, version, payload: payloadFor(data, location, draft), declarationText: settings.declarationText, declarationVersion: settings.declarationVersion,
    clientHash: draft.clientHash, dataHash: hash,
  }).returning({ id: applicationVersions.id });
  const items = pdfItems(data, location.thresholdCents);
  await tx.insert(applicationItems).values(items.map((item) => ({ cardId, versionId: row.id, position: item.position, annex: item.annex, label: item.label, productName: item.productName, requestedCents: item.requestedCents, productUrl: item.productUrl, offers: item.offers, offerReason: item.offerReason })));
  await tx.insert(applicationPdfJobs).values({ versionId: row.id, cardId });
  return row.id;
}

/**
 * Haushaltstitel je Position auf die neue Fassung übertragen (gleiche Anlage, Bezeichnung
 * und Produktname); nicht zuordenbare Positionszeilen entfallen. Neue Revision, damit
 * offene Entwürfe der alten Positionen nicht mehr gespeichert werden können.
 */
async function carryOverItemPlanTx(tx: Tx, cardId: number, oldItems: ApplicationItem[], newItems: ApplicationItem[]) {
  const [plan] = await tx.select().from(cardBudgetPlans).where(eq(cardBudgetPlans.cardId, cardId));
  if (!plan || !plan.allocations.some((row) => row.itemId != null)) return;
  const next = carryOverAllocations(plan.allocations, oldItems, newItems);
  await tx.update(cardBudgetPlans).set({ allocations: next, revision: plan.revision + 1 }).where(eq(cardBudgetPlans.cardId, cardId));
  const carried = next.filter((row) => row.itemId != null).length, dropped = plan.allocations.filter((row) => row.itemId != null).length - carried;
  await tx.insert(cardActivity).values({ cardId, userId: null, type: "budget_plan", detail: `Haushaltstitel-Einplanung an neue Fassung angepasst: ${carried} Position(en) übernommen${dropped ? `, ${dropped} entfallen (Position nicht mehr enthalten oder geändert)` : ""}.` });
}

async function lockedRoutingTx(tx: Tx, location: PortalLocation): Promise<{ board: Board; statusId: number }> {
  // Modulstatus und Standortzeile in derselben Transaktion FOR SHARE sperren, damit ein
  // gleichzeitiges Deaktivieren des Portals oder Umrouten des Standorts nicht überholt wird.
  await tx.select({ id: applicationFormModules.id }).from(applicationFormModules).where(eq(applicationFormModules.id, 1)).for("share");
  const [route] = await tx.select({ boardId: locations.targetBoardId, statusId: locations.targetStatusId }).from(locations).where(and(activeRows.locations, eq(locations.id, location.id))).for("share");
  const [board] = route?.boardId ? await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, route.boardId))).for("share") : [];
  // Dieselbe Verbindung wie die Sperren: keine zweite Pool-Verbindung, solange Sperren gehalten werden.
  const current = (await listPortalLocations(tx)).find((row) => row.id === location.id);
  if (!route?.statusId || !board || !current || current.boardId !== board.id) throw new SubmissionError("Der gewählte Standort nimmt gerade keine Anträge an. Bitte wähle einen anderen Standort.");
  return { board, statusId: route.statusId };
}

type Prepared = { studentCard: Awaited<ReturnType<typeof saveAntragBuffer>> | null };

async function createCardTx(tx: Tx, cardId: number, token: string, data: DraftData, location: PortalLocation, routing: { board: Board; statusId: number }, prepared: Prepared, draft: ApplicationDraft, settings: { declarationText: string; declarationVersion: number }, hash: string, detail: string) {
  const [position] = await tx.select({ value: max(cards.position) }).from(cards).where(and(activeRows.cards, eq(cards.boardId, routing.board.id), eq(cards.statusId, routing.statusId)));
  await tx.insert(cards).values({
    id: cardId, boardId: routing.board.id, statusId: routing.statusId, locationId: location.id, title: data.event.title.trim(), applicant: data.applicant.name.trim(),
    submitterEmail: data.applicant.email.trim(), requestedAmount: totals(data).total, eventDate: data.event.date, token, position: (position?.value ?? -1) + 1,
  });
  await tx.insert(cardActivity).values({ cardId, userId: null, type: "created", detail });
  // Öffentlich (Bestätigung, Antwort) nur bei sichtbarem Kartenfeld „Antragsnummer“.
  const number = visibleCardNumber(await assignCardNumberTx(tx, routing.board.id, cardId), await getVisibleFieldKeys(routing.board.id, tx));
  if (prepared.studentCard) {
    const [file] = await tx.insert(attachments).values({ cardId, kind: "student_card", filename: slotFileName("student_card", prepared.studentCard.filename, number, prepared.studentCard.mime), path: prepared.studentCard.relPath, mime: prepared.studentCard.mime, size: prepared.studentCard.size }).returning();
    await logFileEvent(tx, { ...cardFileFields(file), action: "upload", actor: PUBLIC_ACTOR, boardId: routing.board.id, sha256: prepared.studentCard.sha256, details: { source: "portal", originalFilename: prepared.studentCard.filename } });
  }
  const versionId = await insertVersionTx(tx, cardId, 1, data, location, draft, settings, hash);
  const [card] = await tx.select({ createdAt: cards.createdAt }).from(cards).where(eq(cards.id, cardId));
  await queueConfirmation(tx, "application", routing.board.id, data.applicant.email.trim(), { receiptScope: { kind: "location", id: location.id }, title: data.event.title.trim(), applicant: data.applicant.name.trim(), number, statusLink: token, receivedAt: card.createdAt.toISOString() });
  return { versionId, number };
}

async function copyDraftStudentCard(draft: ApplicationDraft, cardId: number) {
  if (!draft.studentCardPath || !draft.studentCardName || !draft.studentCardMime) return null;
  const bytes = await readFile(absPath(draft.studentCardPath));
  return saveAntragBuffer(cardId, draft.studentCardName, bytes, draft.studentCardMime);
}

export type SubmitInput = { revision: number; dataHash: string; declarationVersion: number; accepted: boolean };

/** Verbindliche Einreichung. Liefert den Status-Token des (neuen bzw. geänderten) Antrags. */
export async function submitDraft(token: string, input: SubmitInput): Promise<{ statusToken: string; cardId: number }> {
  const state = await draftState(token);
  const { draft, location } = state;
  const data = sanitizeDraftForSubmission(state.data);
  if (!input.accepted) throw new SubmissionError("Bitte bestätige die Richtigkeit deiner Angaben.");
  if (draft.revision !== input.revision || state.hash !== input.dataHash) throw new SubmissionError("Deine Angaben haben sich seit der Prüfung geändert. Bitte prüfe den Antrag erneut.");
  if (state.issues.length || !location) throw new SubmissionError("Bitte zuerst alle Angaben vervollständigen.");
  // Die Bereinigung entfernt unsichtbare Zeichen und Steuerzeichen; erst der bereinigte
  // Stand wird gespeichert und muss daher selbst vollständig sein (keine leeren
  // Pflichtangaben, keine nur durch unsichtbare Zeichen verschiedenen Links).
  if (blockingIssues(data, { hasStudentCard: !!draft.studentCardPath, locationValid: true, thresholdCents: location.thresholdCents }).length)
    throw new SubmissionError("Einige Angaben sind nach dem Entfernen unsichtbarer Zeichen leer oder ungültig. Bitte prüfe deine Eingaben.");
  const settings = await getApplicationSettings();
  if (settings.declarationVersion !== input.declarationVersion) throw new SubmissionError("Der Erklärungstext wurde inzwischen aktualisiert. Bitte lies ihn erneut und bestätige ihn.");
  const result = draft.mode === "amendment" ? await submitAmendment(draft, data, location, settings, state.hash) : await submitNew(draft, data, location, settings, state.hash);
  await deleteDraft(draft);
  // Anonyme Portal-Einreichung nutzt öffentliche Chromium-Priorität, damit angemeldete
  // Exporte/Entscheidungen immer ihren reservierten Render-Platz behalten; bei Auslastung
  // holt der Hintergrund-Worker `retryApplicationPdfs` das Antrags-PDF nach.
  await withPublicPdfPriority(() => processApplicationPdf(result.versionId));
  if (result.resubmitted) await applyTriggerAssignments(result.cardId, ["resubmit"]);
  return { statusToken: result.statusToken, cardId: result.cardId };
}

async function submitNew(draft: ApplicationDraft, data: DraftData, location: PortalLocation, settings: { declarationText: string; declarationVersion: number }, hash: string) {
  const reserved = await db.execute(sql`SELECT nextval(pg_get_serial_sequence('cards','id'))::integer AS id`);
  const cardId = Number(reserved.rows[0].id);
  const prepared: Prepared = { studentCard: await copyDraftStudentCard(draft, cardId) };
  try {
    for (let attempt = 0; ; attempt++) {
      const statusToken = generateToken();
      try {
        const outcome = await db.transaction(async (tx) => {
          const [fresh] = await tx.select({ id: applicationDrafts.id }).from(applicationDrafts).where(and(eq(applicationDrafts.id, draft.id), eq(applicationDrafts.revision, draft.revision))).for("update");
          if (!fresh) throw new SubmissionError("Dieser Entwurf wurde inzwischen geändert oder bereits eingereicht.");
          let replaced: Card | null = null;
          if (draft.mode === "replacement") {
            if (draft.sourceCardId == null) throw new SubmissionError("Der ursprüngliche Antrag ist nicht verfügbar.");
            const [old] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, draft.sourceCardId))).for("update");
            if (!old) throw new SubmissionError("Der ursprüngliche Antrag ist nicht mehr verfügbar.");
            if (old.lockedAt) throw new SubmissionError("Dein ursprünglicher Antrag wurde inzwischen entschieden und kann nicht mehr zurückgezogen werden. Bitte wende dich an das Gremium. Dein Entwurf bleibt erhalten.");
            if (old.withdrawnAt) throw new SubmissionError("Dein ursprünglicher Antrag wurde bereits zurückgezogen. Dein Entwurf bleibt erhalten.");
            // Dieselbe verbindliche Prüfung wie beim Rückzug über den Status-Link (Boardtyp,
            // Pflichtspalten, Jahressperre), unter Sperre des alten Boards.
            await assertWithdrawalAllowedTx(tx, old);
            replaced = old;
          }
          const routing = await lockedRoutingTx(tx, location);
          // Interner Verlauf: Nummer des alten Antrags nur auf demselben Board und bei sichtbarem Feld
          // (bei Boardwechsel keine fremde Antragsnummer oder Karten-ID in den Verlauf übernehmen).
          const sameBoardReplacement = replaced != null && replaced.boardId === routing.board.id;
          const replacedNumber = replaced != null && sameBoardReplacement ? visibleCardNumber(replaced.number, await getVisibleFieldKeys(replaced.boardId, tx)) : null;
          const { versionId } = await createCardTx(
            tx, cardId, statusToken, data, location, routing, prepared, draft, settings, hash,
            replaced
              ? (sameBoardReplacement ? `Antrag über das Antragsportal eingereicht (ersetzt Antrag ${replacedNumber ?? `#${replaced.id}`})` : "Antrag über das Antragsportal eingereicht (ersetzt einen früheren Antrag)")
              : "Antrag über das Antragsportal eingereicht",
          );
          if (replaced) {
            // Neutraler Text in cards.withdrawal_reason: eine angezeigte Ersatz-Antragsnummer wird
            // beim Lesen dynamisch aus application_replacements ermittelt (live Board-Zugriff und
            // live Sichtbarkeit des Felds „Antragsnummer“ auf dem Zielboard).
            await withdrawCardTx(tx, replaced, { reason: "Ersetzt durch einen neuen Antrag", source: "replacement" });
            await tx.insert(applicationReplacements).values({ oldCardId: replaced.id, newCardId: cardId });
          }
          await tx.delete(applicationDrafts).where(eq(applicationDrafts.id, draft.id));
          return { versionId, replacedCardId: replaced?.id ?? null };
        });
        return { statusToken, cardId, versionId: outcome.versionId, replacedCardId: outcome.replacedCardId, resubmitted: false };
      } catch (error) {
        if (isTokenConflict(error) && attempt < 3) continue;
        throw error;
      }
    }
  } catch (error) {
    if (prepared.studentCard) await deleteStoredFile(prepared.studentCard.relPath);
    throw error;
  }
}

async function submitAmendment(draft: ApplicationDraft, data: DraftData, location: PortalLocation, settings: { declarationText: string; declarationVersion: number }, hash: string) {
  if (draft.sourceCardId == null) throw new SubmissionError("Der Antrag ist nicht verfügbar.");
  const cardId = draft.sourceCardId;
  const [existingCard] = await db.select().from(attachments).where(and(activeRows.attachments, eq(attachments.cardId, cardId), eq(attachments.kind, "student_card")));
  const existingSha = existingCard ? await readFile(absPath(existingCard.path)).then((bytes) => createHash("sha256").update(bytes).digest("hex")).catch(() => null) : null;
  const replaceStudentCard = !!draft.studentCardSha256 && draft.studentCardSha256 !== existingSha;
  // Prüfsumme des abzulösenden Antrags-PDF außerhalb der Sperren (Protokoll, sonst Platte).
  const preVersion = await currentVersion(cardId);
  const [prePdf] = preVersion?.pdfAttachmentId != null ? await db.select({ id: attachments.id, path: attachments.path }).from(attachments).where(eq(attachments.id, preVersion.pdfAttachmentId)) : [];
  const hashes = await prehashStoredFiles(prePdf ? [{ fileTable: "attachments", fileId: prePdf.id, path: prePdf.path }] : []);
  const prepared: Prepared = { studentCard: replaceStudentCard ? await copyDraftStudentCard(draft, cardId) : null };
  try {
    const outcome = await db.transaction(async (tx) => {
      const [fresh] = await tx.select({ id: applicationDrafts.id }).from(applicationDrafts).where(and(eq(applicationDrafts.id, draft.id), eq(applicationDrafts.revision, draft.revision))).for("update");
      if (!fresh) throw new SubmissionError("Dieser Entwurf wurde inzwischen geändert oder bereits eingereicht.");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x41504c}, ${cardId})`);
      const [card] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId))).for("update");
      if (!card) throw new SubmissionError("Der Antrag ist nicht mehr verfügbar.");
      const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, card.boardId))).for("share");
      const gate = await amendmentGateTx(tx, card, board);
      if (!gate.allowed) throw new SubmissionError(gate.reason);
      // Modulstatus und Standort unter Sperre erneut prüfen (wie submitNew/lockedRoutingTx).
      await tx.select({ id: applicationFormModules.id }).from(applicationFormModules).where(eq(applicationFormModules.id, 1)).for("share");
      await tx.select({ id: locations.id }).from(locations).where(and(activeRows.locations, eq(locations.id, location.id))).for("share");
      const liveLocation = (await listPortalLocations(tx)).find((row) => row.id === location.id);
      if (!liveLocation || liveLocation.boardId !== card.boardId) throw new SubmissionError("Der gewählte Standort nimmt gerade keine Änderungen für dieses Gremium an. Bitte prüfe die Auswahl.");
      // Ausweis unter der Kartensperre erneut lesen: Ein interner Ersatz zwischen Vorprüfung und
      // Sperre führte sonst zu einem zweiten Ausweis-Slot bzw. einer veralteten Entscheidung.
      const lockedCards = await tx.select({ id: attachments.id }).from(attachments).where(and(activeRows.attachments, eq(attachments.cardId, cardId), eq(attachments.kind, "student_card")));
      if (lockedCards.length !== (existingCard ? 1 : 0) || (existingCard && lockedCards[0].id !== existingCard.id))
        throw new SubmissionError("Der Antrag wurde gerade geändert. Bitte die Änderung erneut einreichen.");
      const current = await currentVersion(cardId, tx);
      if (!current) throw new SubmissionError("Für diesen Antrag gibt es keine Fassung aus dem Antragsportal.");
      const now = new Date();
      await tx.update(applicationVersions).set({ supersededAt: now }).where(eq(applicationVersions.id, current.id));
      if (current.pdfAttachmentId != null) {
        const [reclassified] = await tx.update(attachments).set({ kind: "previous_version" }).where(and(eq(attachments.id, current.pdfAttachmentId), eq(attachments.kind, "finance_request"))).returning();
        if (reclassified) await logFileEvent(tx, { ...cardFileFields(reclassified), action: "reclassify", actor: PUBLIC_ACTOR, boardId: card.boardId,
          sha256: await knownFileSha(tx, "attachments", reclassified.id, reclassified.path, hashes), details: { source: "portal", kindBefore: "finance_request", kindAfter: "previous_version", version: current.version } });
      }
      const oldItems = await versionItems(current.id, tx);
      const versionId = await insertVersionTx(tx, cardId, current.version + 1, data, location, draft, settings, hash);
      const newItems = await versionItems(versionId, tx);
      await carryOverItemPlanTx(tx, cardId, oldItems, newItems);
      await carryOverReceiptItemsTx(tx, cardId, oldItems, newItems);
      const inResubmit = board.resubmitStatusId === card.publicStatusId;
      await tx.update(cards).set({ locationId: location.id, title: data.event.title.trim(), applicant: data.applicant.name.trim(), submitterEmail: data.applicant.email.trim(), requestedAmount: totals(data).total, eventDate: data.event.date, amendedAt: now, amendmentSeenAt: null, updatedAt: now, ...(inResubmit ? { resubmittedAt: now } : {}) }).where(eq(cards.id, cardId));
      if (prepared.studentCard) {
        const before = existingCard ? { fileId: existingCard.id, filename: existingCard.filename, size: existingCard.size, mime: existingCard.mime, sha256: existingSha } : null;
        const trashEntryId = existingCard ? await stageAttachmentTrash(tx, cardId, existingCard.id, null, { audit: false }) : null;
        // Ausgeblendete Antragsnummer nicht in den Dateinamen übernehmen (er gelangt in spätere Entwürfe und PDFs).
        const number = visibleCardNumber(card.number, await getVisibleFieldKeys(card.boardId, tx));
        const [file] = await tx.insert(attachments).values({ cardId, kind: "student_card", filename: slotFileName("student_card", prepared.studentCard.filename, number, prepared.studentCard.mime), path: prepared.studentCard.relPath, mime: prepared.studentCard.mime, size: prepared.studentCard.size }).returning();
        await logFileEvent(tx, { ...cardFileFields(file), action: before ? "replace" : "upload", actor: PUBLIC_ACTOR, boardId: card.boardId, sha256: prepared.studentCard.sha256,
          details: { source: "portal", originalFilename: prepared.studentCard.filename, ...(before ? { before: { ...before, trashEntryId } } : {}) } });
      }
      await tx.insert(cardActivity).values({ cardId, userId: null, type: "amendment", detail: `Neue Fassung ${current.version + 1} über den Status-Link eingereicht` });
      await tx.delete(applicationDrafts).where(eq(applicationDrafts.id, draft.id));
      return { versionId, statusToken: card.token, resubmitted: inResubmit };
    });
    return { ...outcome, cardId, replacedCardId: null as number | null };
  } catch (error) {
    if (prepared.studentCard) await deleteStoredFile(prepared.studentCard.relPath);
    throw error;
  }
}

/** Darf für diese Karte eine neue Fassung eingereicht werden? */
/**
 * Darf eine neue Fassung eingereicht werden? Maßgeblich ist der bestätigte öffentliche
 * Status (`publicStatusId`), nicht eine interne, noch unbestätigte Bewegung in eine
 * Sperrspalte: Die Statusseite verrät so keine ausstehende Entscheidung. Abschluss- und
 * aktive Archivspalten sperren Änderungen immer.
 */
export async function amendmentGateTx(tx: Pick<typeof db, "select">, card: Pick<Card, "id" | "boardId" | "statusId" | "publicStatusId" | "lockedAt" | "withdrawnAt" | "deletedAt">, board: Board | undefined): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  if (!board || !board.isApplicationBoard) return { allowed: false, reason: "Für diesen Antrag ist keine Änderung möglich." };
  if (board.closedAt) return { allowed: false, reason: "Änderungen sind nicht mehr möglich, weil das Haushaltsjahr abgeschlossen ist." };
  if (card.lockedAt) return { allowed: false, reason: "Über deinen Antrag wurde bereits entschieden. Änderungen sind nicht mehr möglich." };
  if (card.withdrawnAt) return { allowed: false, reason: "Dein Antrag wurde zurückgezogen." };
  const statuses = await loadRoleStatuses(board.id, tx);
  if (applicationRoleIssues(board, statuses).length) return { allowed: false, reason: "Änderungen sind für diesen Antrag derzeit nicht möglich." };
  const publicStatusId = card.publicStatusId;
  if (publicStatusId == null || !amendmentStatusIds(board, statuses).includes(publicStatusId) || await isPublicFinalStatus(board, publicStatusId, tx)) return { allowed: false, reason: "Dein Antrag wird bereits vom Gremium bearbeitet. Du kannst ihn nur noch zurückziehen und einen neuen Antrag stellen." };
  const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(applicationVersions).where(eq(applicationVersions.cardId, card.id));
  if ((count?.value ?? 0) >= MAX_VERSIONS) return { allowed: false, reason: `Ein Antrag kann höchstens ${MAX_VERSIONS} Fassungen haben. Bitte zieh ihn zurück und stelle einen neuen Antrag.` };
  return { allowed: true };
}

export { DraftError };
