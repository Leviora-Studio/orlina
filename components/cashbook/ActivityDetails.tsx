// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { ChevronRight } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import type { CashbookFile } from "@/lib/cashbook-types";
import { cashbookActivityChanges, formatCashbookActivityValue } from "@/lib/cashbook/activity-display";

export function ActivityDetails({ detail, people, files = [] }: {
    detail: Record<string, unknown>;
    people: Record<string, string>;
    files?: CashbookFile[];
}) {
    const { rows, comparison, hasComparison } = cashbookActivityChanges(detail);
    const display = (key: string, value: unknown, snapshot: unknown = detail.after ?? detail.data) =>
        formatCashbookActivityValue(key, value, people, {
            payment: snapshot != null && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot as Record<string, unknown> : null,
            files,
        });

    const fileNames = Array.isArray(detail.files) ? detail.files.map((file: Record<string, unknown>) => String(file.filename)) : [];
    const plain = <>
        {detail.comment != null && String(detail.comment).trim() && <p className="whitespace-pre-wrap text-primary">{String(detail.comment)}</p>}
        {detail.reason != null && <p className="whitespace-pre-wrap text-primary">Begründung: {String(detail.reason)}</p>}
        {detail.role != null && <p>Unterschreibende Rolle: {display("role", detail.role)}</p>}
        {detail.filename != null && <p className="break-all">Datei: {String(detail.filename)}</p>}
        {detail.label != null && <p className="break-all">Bezeichnung: {String(detail.label)}</p>}
        {detail.url != null && <p className="break-all">Link: {String(detail.url)}</p>}
        {fileNames.map((name, index) => <p key={index} className="break-all">Datei erstellt: {name}</p>)}
    </>;
    // Vorher/Nachher-Tabellen sind aufklappbar, damit der Verlauf als Zeitleiste lesbar bleibt.
    return <div className="mt-2 space-y-2 text-sm text-secondary">
        {plain}
        {rows.length > 0 ? <details className="group/changes">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-small font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden">
                <Icon icon={ChevronRight} size={14} className="transition-transform duration-fast group-open/changes:rotate-90"/>
                {comparison ? `${rows.length} ${rows.length === 1 ? "Änderung" : "Änderungen"} anzeigen` : `${rows.length} erfasste ${rows.length === 1 ? "Angabe" : "Angaben"} anzeigen`}
            </summary>
            <div className="mt-2 overflow-x-auto rounded-lg border border-subtle">
                <table className="w-full table-fixed text-left text-sm">
                    <caption className="sr-only">{comparison ? "Geänderte Angaben – unveränderte Angaben werden nicht aufgeführt." : "Bei diesem Schritt erfasste Angaben"}</caption>
                    <thead className="bg-neutral-50 text-xs text-muted"><tr><th scope="col" className={`${comparison ? "w-[30%]" : "w-[40%]"} px-3 py-2 font-medium`}>Angabe</th>{comparison && <th scope="col" className="px-3 py-2 font-medium">Vorher</th>}<th scope="col" className="px-3 py-2 font-medium">{comparison ? "Nachher" : "Wert"}</th></tr></thead>
                    <tbody>{rows.map(row => <tr key={row.key} className="border-t border-subtle align-top">
                        <th scope="row" className="px-3 py-2 font-medium text-primary [overflow-wrap:anywhere]">{row.label}</th>
                        {comparison && <td className="whitespace-pre-line px-3 py-2 text-muted [overflow-wrap:anywhere]">{row.hasBefore ? display(row.key, row.before, detail.before) : "Nicht protokolliert"}</td>}
                        <td className="whitespace-pre-line px-3 py-2 text-primary [overflow-wrap:anywhere]">{display(row.key, row.after)}</td>
                    </tr>)}</tbody>
                </table>
            </div>
            {comparison && <p className="mt-1.5 text-xs text-muted">Unveränderte Angaben werden nicht aufgeführt.</p>}
        </details> : hasComparison && <p className="text-muted">Keine Angaben geändert.</p>}
    </div>;
}
