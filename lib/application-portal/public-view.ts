// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Öffentliche Sicht eines Portal-Antrags über den Status-Link (docs/ANTRAGSPORTAL_PLAN.md).
// Eingereichte Angaben und eingeplante Haushaltstitel je Position sind sichtbar (Titel nicht bei abgelehnten/zurückgezogenen Anträgen)
// (IBAN gekürzt), genehmigte Beträge und der Antragsbescheid erst nach der Kartensperre. Die öffentliche API bleibt unverändert.
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boards, cards } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { resolveApplicationCardId } from "@/lib/public-status";
import { maskIban } from "@/lib/application-portal/model";
import { amendmentGateTx } from "@/lib/application-portal/submission";
import { withdrawalGate } from "@/lib/application-portal/withdrawal";
import { cardVersions, currentVersion, itemTotals, versionItems, versionPayload } from "@/lib/application-portal/versions";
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
  const pdfVisible = isCardAttachmentVisible({ kind: "finance_request" }, await getVisibleFieldKeys(card.boardId));
  const pdfIds = pdfVisible ? versions.map((row) => row.pdfAttachmentId).filter((id): id is number => id != null) : [];
  const pdfs = pdfIds.length ? await db.select({ id: attachments.id, filename: attachments.filename }).from(attachments).where(inArray(attachments.id, pdfIds)) : [];
  const [decision] = locked && pdfVisible ? await db.select({ id: attachments.id, filename: attachments.filename, mime: attachments.mime }).from(attachments).where(and(eq(attachments.cardId, card.id), eq(attachments.kind, "decision"))) : [];
  const amendment = await amendmentGateTx(db, card, board);
  const withdraw = await withdrawalGate(card);
  // Eingeplanter Haushaltstitel je Position (Nummer und Bezeichnung, kein Konto): nicht vertraulich,
  // damit Antragstellende Käufe verschiedener Titel auf getrennten Quittungen abrechnen. Abgelehnte
  // (gesperrte) und zurückgezogene Anträge rechnen nichts ab: Die interne Planung bleibt dann verborgen,
  // wie im Ablehnungsbescheid.
  const showTitles = !(locked && card.applicationDecision === "rejected") && card.withdrawnAt == null;
  const titles = showTitles ? await itemPlanTitles(card.id) : new Map<number, ItemPlanTitle>();
  // Genehmigte Beträge nur nach der Sperre und nur bei einer Annahme: Bei einer Ablehnung bleiben
  // intern vorläufig eingetragene Beträge auch in den übertragenen Seitendaten verborgen.
  const showApproved = locked && card.applicationDecision === "approved";
  const publicItems = items.map((item) => ({ id: item.id, annex: item.annex, label: item.label, productName: item.productName, requestedCents: item.requestedCents, approvedCents: showApproved ? item.approvedCents : null, budgetTitle: titles.get(item.id)?.label ?? null }));
  return {
    locked,
    version: version.version,
    submittedAt: version.submittedAt,
    pdfPending: version.pdfState !== "ready",
    // Nur der Name: Kontaktadressen gehören nicht in öffentliche Statusansichten.
    applicant: { name: payload.applicant.name },
    event: payload.event,
    locationName: payload.locationName,
    payee: payload.payee ? { holder: payload.payee.holder, iban: maskIban(payload.payee.iban), bank: payload.payee.bank, reason: payload.payee.reason } : null,
    items: publicItems,
    totals: showApproved ? itemTotals(items) : itemTotals(items.map((item) => ({ ...item, approvedCents: null }))),
    versions: versions.map((row) => ({ version: row.version, submittedAt: row.submittedAt, current: row.supersededAt == null, pdf: pdfs.find((pdf) => pdf.id === row.pdfAttachmentId) ?? null })),
    decision: decision ? { ...decision, kind: card.applicationDecision } : null,
    withdrawn: card.withdrawnAt ? { at: card.withdrawnAt, reason: card.withdrawalReason } : null,
    canAmend: amendment.allowed,
    amendReason: amendment.allowed ? null : amendment.reason,
    canWithdraw: withdraw.allowed,
    canReplace: !amendment.allowed && withdraw.allowed,
  };
}

export type PortalPublicView = NonNullable<Awaited<ReturnType<typeof portalPublicView>>>;
