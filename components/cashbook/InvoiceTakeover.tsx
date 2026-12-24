// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import type { CashbookPayment } from "@/lib/cashbook-types";
import { invoicePayment } from "@/lib/e-invoice/payment";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { formatCents } from "@/lib/money";

/** Übernimmt Angaben aus den ausgewählten E-Rechnungen in die Zahlungsfelder; gespeichert wird dadurch nichts. */
export function InvoiceTakeover({ invoices, application, onApply }: { invoices: InvoiceSummary[]; application: boolean; onApply: (patch: Partial<CashbookPayment>) => void }) {
    const payment = invoicePayment(invoices);
    if (!payment) return null;
    const { transfer, total } = payment;
    return <div className="space-y-2 rounded-lg border border-subtle bg-sunken/40 p-3">
        <p className="text-sm font-medium text-primary">{invoices.length === 1 ? "E-Rechnung ausgewählt" : `${invoices.length} E-Rechnungen ausgewählt`}</p>
        <div className="flex flex-wrap items-center gap-2">
            {/* Die Bank steht nicht in der Rechnung; eine zuvor eingetragene gehört womöglich zu einem anderen Konto. */}
            {transfer && <button type="button" className="btn-secondary btn-wrap max-w-full" onClick={() => onApply({ amount: transfer.amount, holder: transfer.holder, iban: transfer.iban, bank: "", purpose: transfer.purpose })}>Rechnungsdaten übernehmen ({formatCents(transfer.amount)})</button>}
            {total != null && <button type="button" className="btn-secondary btn-wrap max-w-full" onClick={() => onApply({ amount: total })}>Nur Betrag übernehmen ({formatCents(total)})</button>}
        </div>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
            {transfer ? <li>„Rechnungsdaten übernehmen“ füllt Betrag, Kontoinhaber ({transfer.holder || "nicht angegeben"}), IBAN und Verwendungszweck. Die Bank steht nicht in der Rechnung und muss ergänzt werden{transfer.bic ? ` (BIC ${transfer.bic})` : ""}.</li> : <li>{payment.reason}</li>}
            {application && <li>Wurde der Einkauf bereits ausgelegt, geht das Geld an die antragstellende Person: Dann nur den Betrag übernehmen und die Überweisungsdaten aus Anlage B verwenden.</li>}
            {payment.notes.map(note => <li key={note}>{note}</li>)}
            <li>Bitte alles vor dem Speichern prüfen; jede Angabe bleibt änderbar.</li>
        </ul>
    </div>;
}
