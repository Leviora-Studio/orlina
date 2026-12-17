// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Öffentliche Sicht eines Portal-Antrags über den Status-Link (docs/ANTRAGSPORTAL_PLAN.md).
// Eingereichte Angaben und eingeplante Haushaltstitel je Position sind sichtbar (Titel nicht bei abgelehnten/zurückgezogenen Anträgen)
// (IBAN gekürzt), genehmigte Beträge und der Antragsbescheid erst nach der Kartensperre. Die öffentliche API bleibt unverändert.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationReplacements, attachments, boards, cards } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { resolveApplicationCardId } from "@/lib/public-status";
import { maskIban } from "@/lib/application-portal/model";
import { amendmentGateTx } from "@/lib/application-portal/submission";
import { withdrawalGate } from "@/lib/application-portal/withdrawal";
import { cardVersions, currentVersion, itemTotals, versionItems, versionPayload } from "@/lib/application-portal/versions";
import { listPortalLocations } from "@/lib/application-portal/settings";
import { itemPlanTitles, type ItemPlanTitle } from "@/lib/application-portal/item-plan-db";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";

export async function portalPublicView(statusToken: string) {
  const cardId = await resolveApplicationCardId(statusToken);
  if (!cardId) return null;
  const [card] = await db.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  if (!card) return null;
  const version = await currentVersion(card.id);
  if (!version) return null;
  const [board] = await db.select().from(boards).where(eq(boards.id, card.boardId));
  const locked = card.lockedAt != null;
  const items = await versionItems(version.id);
  const payload = versionPayload(version);
  const versions = await cardVersions(card.id);
  // Antrags-PDFs und Bescheid folgen wie intern und in der Download-Route dem Bereich „Finanzantrag“.
  const visible = await getVisibleFieldKeys(card.boardId);
  const pdfVisible = isCardAttachmentVisible({ kind: "finance_request" }, visible);
  const pdfIds = pdfVisible ? versions.map((row) => row.pdfAttachmentId).filter((id): id is number => id != null) : [];
  const pdfs = pdfIds.length ? await db.select({ id: attachments.id, filename: attachments.filename }).from(attachments).where(inArray(attachments.id, pdfIds)) : [];
  const [decision] = locked && pdfVisible ? await db.select({ id: attachments.id, filename: attachments.filename, mime: attachments.mime }).from(attachments).where(and(eq(attachments.cardId, card.id), eq(attachments.kind, "decision"))) : [];
  const amendment = await amendmentGateTx(db, card, board);
  const withdraw = await withdrawalGate(card);
  const portalLocations = await listPortalLocations();
  const portalActive = portalLocations.length > 0;
  const amendPortalActive = portalLocations.some((loc) => loc.boardId === card.boardId);
  const canAmend = amendment.allowed && amendPortalActive;
  const amendReason = !amendment.allowed ? amendment.reason : amendPortalActive ? null : "Änderungen über das Antragsportal sind derzeit nicht möglich.";
  // Eingeplanter Haushaltstitel je Position (Nummer und Bezeichnung, kein Konto): nicht vertraulich,
  // damit Antragstellende Käufe verschiedener Titel auf getrennten Quittungen abrechnen. Abgelehnte
  // (gesperrte oder bestätigte Ablehnungsspalte) und zurückgezogene Anträge rechnen nichts ab:
  // Die interne Planung bleibt dann verborgen, wie im Ablehnungsbescheid.
  const rejected = (locked && card.applicationDecision === "rejected") || (board?.rejectedStatusId != null && card.publicStatusId === board.rejectedStatusId);
  const showTitles = !rejected && card.withdrawnAt == null;
  const titles = showTitles ? await itemPlanTitles(card.id) : new Map<number, ItemPlanTitle>();
  // Genehmigte Beträge nur nach der Sperre, bei Annahme, nicht abgelehnt, sichtbarem Betragsfeld
  // und sichtbarem Antrags-/Bescheidbereich (ansonsten auch nicht im RSC-Payload).
  const showApproved = locked && card.applicationDecision === "approved" && !rejected && visible.has("approved_amount") && pdfVisible;
  // Ausgeblendete Felder bleiben auch über den Status-Link verborgen (Anlage A: Produkt; Anlage B: Zahlungsempfänger).
  const annexAVisible = visible.has("annex_a");
  const publicItems = items.map((item) => ({ id: item.id, annex: item.annex, label: item.label, productName: item.annex === "A" && !annexAVisible ? null : item.productName, requestedCents: item.requestedCents, approvedCents: showApproved ? item.approvedCents : null, budgetTitle: titles.get(item.id)?.label ?? null }));
  // Ersatz-Hinweis dynamisch aus application_replacements + live Sichtbarkeit des Felds „Antragsnummer“
  // auf dem Zielboard ableiten (kein dauerhafter Klartext-Snapshot einer später ausgeblendeten Nummer).
  let withdrawnReason = card.withdrawalReason;
  if (card.withdrawnAt && card.withdrawalSource === "replacement") {
    const [rep] = await db
      .select({ number: cards.number, boardId: cards.boardId })
      .from(applicationReplacements)
      .innerJoin(cards, and(activeRows.cards, eq(cards.id, applicationReplacements.newCardId)))
      .where(eq(applicationReplacements.oldCardId, card.id))
      .limit(1);
    const repNumber = rep?.number && (await getVisibleFieldKeys(rep.boardId)).has("number") ? rep.number : null;
    withdrawnReason = repNumber ? `Ersetzt durch Antrag ${repNumber}` : "Ersetzt durch einen neuen Antrag";
  }
  return {
    locked,
    showApproved,
    version: version.version,
    submittedAt: version.submittedAt,
    pdfPending: version.pdfState !== "ready",
    // Nur der Name: Kontaktadressen gehören nicht in öffentliche Statusansichten.
    applicant: { name: visible.has("applicant") ? payload.applicant.name : "" },
    event: { ...payload.event, date: visible.has("event_date") ? payload.event.date : "" },
    locationName: payload.locationName,
    // Ohne Begründung: Die Statusseite zeigt sie nicht an.
    payee: payload.payee && visible.has("annex_b") ? { holder: payload.payee.holder, iban: maskIban(payload.payee.iban), bank: payload.payee.bank } : null,
    items: publicItems,
    totals: showApproved ? itemTotals(items) : itemTotals(items.map((item) => ({ ...item, approvedCents: null }))),
    versions: versions.map((row) => ({ version: row.version, submittedAt: row.submittedAt, current: row.supersededAt == null, pdf: pdfs.find((pdf) => pdf.id === row.pdfAttachmentId) ?? null })),
    decision: decision ? { ...decision, kind: card.applicationDecision } : null,
    withdrawn: card.withdrawnAt ? { at: card.withdrawnAt, reason: withdrawnReason } : null,
    canAmend,
    amendReason,
    canWithdraw: withdraw.allowed,
    canReplace: !canAmend && withdraw.allowed && portalActive,
  };
}

export type PortalPublicView = NonNullable<Awaited<ReturnType<typeof portalPublicView>>>;
