// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import type { InvoiceSummary } from "./e-invoice/summary";
import type { NumberingConfig } from "./numbering";
// Feld für Ort/Datum der zweiten Unterschrift in neu erzeugten Anweisungsformularen.
export const CASHBOOK_SECOND_PLACE_DATE_FIELD = "OrlinaSecondSignerPlaceDate";
// Feldname aus der Zeit vor der Umbenennung: bereits erzeugte (auch erstsignierte)
// Formulare enthalten ihn und werden damit weiter fertig unterschrieben.
export const LEGACY_CASHBOOK_SECOND_PLACE_DATE_FIELD = "GremioSecondSignerPlaceDate";
export type CashbookRole = "speaker" | "finance";
/** Ausgaben laufen über Anweisung und zwei Unterschriften; Einnahmen werden direkt gebucht. */
export type CashbookEntryKind = "expense" | "income";
export type CashbookConfig = {
    speakerId: number | null;
    financeId: number | null;
    officeId: number | null;
    numbering: NumberingConfig;
    bookingNumbering: {prefix:string;digits:number;year?:string;code?:string};
    sourceBoardIds: number[];
    templatePath: string | null;
    mapping: Record<string, string>;
    purposeTemplate: string;
};
export const defaultCashbookConfig: CashbookConfig = { speakerId: null, financeId: null, officeId: null, bookingNumbering:{prefix:"B",digits:4}, numbering: { prefix: "G", year: "", code: "", separator: "_", padding: 3 }, sourceBoardIds: [], templatePath: null, mapping: {}, purposeTemplate: "{{purpose}} {{number}} / HT{{budgetTitle}}" };
export type CashbookPayment = {
    cardId: number | null;
    business: boolean;
    number: string;
    receiptIds: number[];
    amount: number;
    budgetTitle: string;
    holder: string;
    iban: string;
    bank: string;
    purpose: string;
    place: string;
    date: string;
};
export const paymentFields = [{ key: "amount", label: "Betrag" }, { key: "budgetTitle", label: "Haushaltstitel" }, { key: "holder", label: "Kontoinhaber" }, { key: "iban", label: "IBAN" }, { key: "bank", label: "Bank" }, { key: "purpose", label: "Verwendungszweck (optional)" }] as const;
/** Angaben einer Einnahme. IBAN, Bank, Antrag und Quittungsauswahl bleiben leer. */
export const incomeFields = [{ key: "amount", label: "Betrag" }, { key: "budgetTitle", label: "Einnahmetitel" }, { key: "holder", label: "Erhalten von" }, { key: "purpose", label: "Verwendungszweck (optional)" }] as const;
/** Felder einer Buchung in der Reihenfolge der Anzeige, abhängig von der Art. */
export function entryFields(kind: CashbookEntryKind) { return kind === "income" ? incomeFields : paymentFields; }
export type CashbookFile = {
    id: string;
    filename: string;
    path: string;
    mime: string;
    sha256: string;
    kind: "application" | "decision" | "annex_a" | "annex_b" | "receipt" | "invoice_original" | "form" | "prepared" | "signed" | "voucher" | "protocol";
    sourceMeetingId?: number;
    sourceProtocolId?: number;
    signatureDetails?: { place: string; date: string; userId: number };
    sourceCardId?:number;
    sourceAttachmentId?:number;
    secondPlaceDate?: {
        page: number;
        xRatio: number;
        yRatio: number;
        wRatio: number;
        hRatio: number;
    }[];
    /** Prefix containing the first signature; incremental PDF updates preserve these bytes. */
    firstSignature?: { byteLength: number; sha256: string };
    obsolete?: boolean;
    /** Eckdaten einer E-Rechnung (nur `receipt`). */
    invoice?: InvoiceSummary;
    /** Nur `invoice_original`: ID der Quittung, deren unverändertes XML-Original diese Datei ist. */
    originalOf?: string;
    role?: CashbookRole;
};
export const purposeFields = ["purpose", "number", "receipts", "amount", "budgetTitle", "holder", "iban", "bank", "place", "date"] as const;

/** A resolved warning remains in the audit history, but is no longer actionable. */
export function hasOpenCashbookFlag(entry: { flaggedAt: Date | string | null; flagResolvedAt: Date | string | null }): boolean {
    return !!entry.flaggedAt && !entry.flagResolvedAt;
}

export type CashbookMeetingSnapshot = { id: number; title: string; area: string; date: string | null };

/** Kontostand eines Kassenbuchs: Anfangsbestand + Einnahmen − Ausgaben der aktuell gültigen Buchungsstände. */
export function cashbookBalance(openingBalance: number | null, entries: { id: number; correctsId: number | null; state: string; kind: CashbookEntryKind; data: { amount: number } }[]) {
    const superseded = new Set(entries.flatMap(entry => entry.correctsId == null ? [] : [entry.correctsId]));
    let income = 0, expense = 0;
    for (const entry of entries) {
        if (entry.state !== "posted" || superseded.has(entry.id)) continue;
        if (entry.kind === "income") income += entry.data.amount; else expense += entry.data.amount;
    }
    const opening = openingBalance ?? 0;
    return { opening, hasOpening: openingBalance != null, income, expense, balance: opening + income - expense };
}
