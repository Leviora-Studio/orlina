// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Lesemodell eingereichter Anträge (Antragsfassungen, Positionen) und Umwandlung
// zwischen Fassung und Entwurf (docs/ANTRAGSPORTAL_PLAN.md).
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationItems, applicationVersions, type ApplicationItem, type ApplicationVersion } from "@/lib/db/schema";
import { emptyDraft, type DraftData } from "@/lib/application-portal/model";

type Reader = Pick<typeof db, "select">;

/** Gespeicherte Fassungsdaten (ohne Positionen, die in application_items liegen). */
export type VersionPayload = {
  locationId: number | null;
  locationName: string;
  applicant: DraftData["applicant"];
  event: DraftData["event"];
  payee: DraftData["payee"] | null;
  studentCard: { name: string; sha256: string } | null;
};

export function versionPayload(version: Pick<ApplicationVersion, "payload">): VersionPayload {
  const payload = version.payload as Partial<VersionPayload>;
  const empty = emptyDraft();
  return {
    locationId: typeof payload.locationId === "number" ? payload.locationId : null,
    locationName: typeof payload.locationName === "string" ? payload.locationName : "",
    // Nur bekannte Angaben übernehmen (ältere Demo-Fassungen enthielten noch einen Studiengang).
    applicant: { name: payload.applicant?.name ?? empty.applicant.name, email: payload.applicant?.email ?? empty.applicant.email },
    event: { ...empty.event, ...(payload.event ?? {}) },
    payee: payload.payee ? { ...empty.payee, ...payload.payee } : null,
    studentCard: payload.studentCard ?? null,
  };
}

export async function currentVersion(cardId: number, reader: Reader = db): Promise<ApplicationVersion | null> {
  const [row] = await reader.select().from(applicationVersions).where(and(eq(applicationVersions.cardId, cardId), isNull(applicationVersions.supersededAt)));
  return row ?? null;
}

export async function cardVersions(cardId: number, reader: Reader = db): Promise<ApplicationVersion[]> {
  return reader.select().from(applicationVersions).where(eq(applicationVersions.cardId, cardId)).orderBy(desc(applicationVersions.version));
}

export async function versionItems(versionId: number, reader: Reader = db): Promise<ApplicationItem[]> {
  return reader.select().from(applicationItems).where(eq(applicationItems.versionId, versionId)).orderBy(asc(applicationItems.position));
}

/** Vorausgefüllte Entwurfsdaten aus einer eingereichten Fassung. */
export function draftFromVersion(version: ApplicationVersion, items: ApplicationItem[]): DraftData {
  const payload = versionPayload(version);
  return {
    applicant: payload.applicant,
    event: payload.event,
    items: items.map((item) => ({
      id: `p${item.position + 1}`, label: item.label, amountCents: item.requestedCents, invoice: item.annex === "A",
      productName: item.productName ?? "", productUrl: item.productUrl ?? "",
      offers: item.offers.map((offer) => ({ url: offer.url, priceCents: offer.priceCents })), offerReason: item.offerReason ?? "",
    })),
    invoiceChosen: true,
    receiptConfirmed: true,
    payee: payload.payee ?? { holder: payload.applicant.name, iban: "", bank: "", reason: "" },
    holderTouched: !!payload.payee && payload.payee.holder !== payload.applicant.name,
  };
}

/**
 * Entwurf für den Status-Link (Änderung, Neu stellen): ohne Kontakt-E-Mail und IBAN.
 * Wer nur den Status-Link kennt, soll diese Angaben nicht in einen neuen, frei
 * abrufbaren Entwurf kopieren können; Antragstellende geben sie erneut ein.
 */
export function publicDraftFromVersion(version: ApplicationVersion, items: ApplicationItem[]): DraftData {
  const data = draftFromVersion(version, items);
  return { ...data, applicant: { ...data.applicant, email: "" }, payee: { ...data.payee, iban: "" } };
}

export const itemTotals = (items: Pick<ApplicationItem, "annex" | "requestedCents" | "approvedCents">[]) => {
  const group = (annex?: "A" | "B") => items.filter((item) => !annex || item.annex === annex);
  const requested = (list: typeof items) => list.reduce((sum, item) => sum + item.requestedCents, 0);
  const approved = (list: typeof items) => list.reduce((sum, item) => sum + (item.approvedCents ?? 0), 0);
  return {
    a: { requested: requested(group("A")), approved: approved(group("A")) },
    b: { requested: requested(group("B")), approved: approved(group("B")) },
    total: { requested: requested(group()), approved: approved(group()) },
    undecided: items.filter((item) => item.approvedCents == null).length,
  };
};

/**
 * Fingerabdruck der Daten, die ein Bescheid wiedergibt (Entscheidung, aktuelle
 * Fassung, genehmigte Beträge, Haushaltstitel je Position, Hinweis). Weicht er ab, ist der Bescheid veraltet.
 */
export function decisionFingerprint(input: { decision: string; versionId: number; items: Pick<ApplicationItem, "id" | "approvedCents">[]; applicantNote: string | null; titles?: ReadonlyMap<number, string> }): string {
  // Eingeplante Haushaltstitel je Position (Migration 0131) stehen im Bescheid. Positionen
  // ohne Titel behalten das bisherige Format, damit ältere Bescheide aktuell bleiben.
  const lines = [input.decision, `v${input.versionId}`, ...input.items.map((item) => { const title = input.titles?.get(item.id); return `${item.id}:${item.approvedCents ?? "-"}${title ? `:ht=${title}` : ""}`; }), `note:${(input.applicantNote ?? "").trim()}`];
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}
