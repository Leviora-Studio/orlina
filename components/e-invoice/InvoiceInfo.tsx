// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { Download, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import type { InvoiceDuplicate } from "@/lib/e-invoice/duplicates";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { formatCents } from "@/lib/money";

const dateDe = (value: string) => value.split("-").reverse().join(".");
const groupedIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, "$1\u00a0");
/** Betrag einer Rechnung; andere Währungen ausdrücklich mit ihrem Kürzel statt „€“. */
export const invoiceAmount = (cents: number | null, currency: string) => (cents == null ? "" : currency === "EUR" ? formatCents(cents) : `${formatCents(cents).replace(/\s*€$/, "")} ${currency || "(Währung fehlt)"}`);

/** Eine Zeile zum Wiedererkennen: Rechnungssteller, Nummer, Datum, Betrag. */
export function invoiceLine(invoice: InvoiceSummary): string {
  return [invoice.seller, invoice.number && `Nr. ${invoice.number}`, invoice.issueDate && dateDe(invoice.issueDate), invoiceAmount(invoice.totalCents ?? invoice.dueCents, invoice.currency)].filter(Boolean).join(" · ");
}

/** Link auf die unveränderte XML-Datei; das PDF daneben ist nur ihre lesbare Fassung. */
export function OriginalInvoiceLink({ href, className = "" }: { href: string; className?: string }) {
  return <a href={href} download className={`inline-flex items-center gap-1 text-xs font-medium text-link hover:underline ${className}`}><Icon icon={Download} size={14} />Originalrechnung (XML)</a>;
}

/** Aus der E-Rechnung gelesene Angaben unter einem Beleg. */
export function InvoiceInfo({ invoice, originalHref, duplicates = [] }: { invoice: InvoiceSummary; originalHref?: string | null; duplicates?: InvoiceDuplicate[] }) {
  const facts: [string, string][] = [
    ["Rechnungssteller", invoice.seller], ["Rechnungsempfänger", invoice.buyer], ["Rechnungsnummer", invoice.number],
    ["Rechnungsdatum", invoice.issueDate && dateDe(invoice.issueDate)], ["Fällig am", invoice.dueDate && dateDe(invoice.dueDate)],
    ["Rechnungsbetrag", invoiceAmount(invoice.totalCents, invoice.currency)], ["Noch zu zahlen", invoiceAmount(invoice.dueCents, invoice.currency)],
    ...invoice.accounts.map((account): [string, string] => ["Konto", [account.holder, groupedIban(account.iban), account.bic && `BIC ${account.bic}`].filter(Boolean).join(" · ")]),
    ["Verwendungszweck", invoice.remittance],
  ];
  return <div className="mt-2 space-y-2 text-sm">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <Badge tone="brand" title={invoice.format}>E-Rechnung</Badge>
      <span className="min-w-0 [overflow-wrap:anywhere] text-secondary">{invoiceLine(invoice)}</span>
    </div>
    {duplicates.length > 0 && <p className="flex items-start gap-1.5 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-warning-900">
      <Icon icon={TriangleAlert} size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0 [overflow-wrap:anywhere]">Diese Rechnung ist auch hier hinterlegt: {duplicates.map((duplicate, index) => <span key={duplicate.label}>{index > 0 && ", "}{duplicate.href ? <Link className="font-medium underline" href={duplicate.href}>{duplicate.label}</Link> : duplicate.label}</span>)}. Bitte prüfen, damit sie nicht doppelt bezahlt wird.</span>
    </p>}
    <details>
      <summary className="w-fit cursor-pointer text-xs font-medium text-link hover:underline">Rechnungsdaten anzeigen{invoice.warnings.length > 0 ? ` (${invoice.warnings.length} ${invoice.warnings.length === 1 ? "Hinweis" : "Hinweise"})` : ""}</summary>
      <div className="mt-2 space-y-2 rounded-lg border border-subtle bg-sunken/40 p-3">
        <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">{facts.filter(([, value]) => value).map(([label, value], index) => <div key={index} className="min-w-0"><dt className="text-xs text-muted">{label}</dt><dd className="[overflow-wrap:anywhere] text-primary">{value}</dd></div>)}</dl>
        {invoice.warnings.length > 0 && <ul className="list-disc space-y-1 pl-5 text-xs text-warning-800">{invoice.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
        <p className="text-xs text-muted">{invoice.format}. {invoice.embedded ? "Die Rechnungsdaten stecken in diesem PDF; es ist zugleich die Originalrechnung." : "Rechtlich maßgeblich ist die XML-Datei. Das PDF ist die daraus erzeugte lesbare Fassung."}</p>
      </div>
    </details>
    {originalHref && <OriginalInvoiceLink href={originalHref} />}
  </div>;
}
