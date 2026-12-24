// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight, Download } from "lucide-react";
import { FileInput } from "@/components/FileInput";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { Badge, CountPill } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { InvoiceInfo } from "@/components/e-invoice/InvoiceInfo";
import type { CashbookFile } from "@/lib/cashbook-types";
import type { InvoiceDuplicate } from "@/lib/e-invoice/duplicates";
import { RECEIPT_ACCEPT } from "@/lib/e-invoice/files";
import type { InvoiceSummary } from "@/lib/e-invoice/summary";
import { removeBusinessReceiptAction } from "@/app/intern/kassenbuch/actions";
import { useEntryControls } from "./EntryControls";

export type EntryFile = { id: string; filename: string; mime: string; obsolete?: boolean; kind?: CashbookFile["kind"]; originalOf?: string; invoice?: InvoiceSummary | null; duplicates?: InvoiceDuplicate[] };

const GROUPS: { key: string; title: string; kinds: CashbookFile["kind"][] }[] = [
    { key: "form", title: "Anweisungsformular", kinds: ["form", "prepared", "signed"] },
    { key: "voucher", title: "Buchungsbeleg", kinds: ["voucher"] },
    { key: "application", title: "Antrag und Bescheid", kinds: ["decision", "application", "annex_a", "annex_b"] },
    { key: "receipt", title: "Quittungen", kinds: ["receipt"] },
    { key: "protocol", title: "Ergebnisprotokoll", kinds: ["protocol"] },
];
const KIND_LABELS: Partial<Record<CashbookFile["kind"], string>> = { decision: "Bescheid", application: "Antrag", annex_a: "Anlage A", annex_b: "Anlage B" };

/** Documents of one cashbook entry, grouped by purpose; earlier versions collapsed. */
export function EntryDocuments({ files: allFiles, notice }: { files: EntryFile[]; notice?: ReactNode }) {
    const c = useEntryControls();
    const router = useRouter();
    const [pending, setPending] = useState(false), [error, setError] = useState("");
    const business = c.data.business, canUpload = c.canDraft && business;
    // Eine Originalrechnung (XML) gehört zu ihrer Quittung und erscheint dort als Link, nicht als eigene Unterlage.
    const files = allFiles.filter(f => f.kind !== "invoice_original");
    const originals = new Map(allFiles.flatMap(f => f.kind === "invoice_original" && f.originalOf ? [[f.originalOf, f.id] as const] : []));
    const current = files.filter(f => !f.obsolete), earlier = files.filter(f => f.obsolete);
    const known = new Set(GROUPS.flatMap(g => g.kinds));
    const groups = [...GROUPS.map(g => ({ ...g, files: current.filter(f => f.kind && g.kinds.includes(f.kind)) })), { key: "other", title: "Weitere Unterlagen", kinds: [], files: current.filter(f => !f.kind || !known.has(f.kind)) }]
        .filter(g => g.files.length > 0 || (g.key === "receipt" && canUpload));
    async function remove(fileId: string) {
        if (pending) return;
        setPending(true); setError("");
        try { const result = await removeBusinessReceiptAction(c.id, c.revision, fileId); if (result.error) setError(result.error); else router.refresh(); }
        finally { setPending(false); }
    }
    const row = (f: EntryFile, { badge }: { badge?: ReactNode } = {}) => <li key={f.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1"><AttachmentLink id={c.id} filename={f.filename} mime={f.mime} src={`/api/cashbook/${c.id}/file?file=${f.id}`} editable={false} className={`min-w-0 text-left [overflow-wrap:anywhere] text-sm font-medium ${f.obsolete ? "text-muted" : "text-primary"} hover:text-link`}/>{badge}</div>
        {f.invoice && <div className="order-last basis-full"><InvoiceInfo invoice={f.invoice} originalHref={originals.has(f.id) ? `/api/cashbook/${c.id}/file?file=${originals.get(f.id)}` : null} duplicates={f.duplicates}/></div>}
        {canUpload && f.kind === "receipt" && !f.obsolete && <button disabled={pending || c.dirty} className="btn-secondary btn-sm" onClick={() => void remove(f.id)}>Aus Entwurf entfernen</button>}
    </li>;
    return <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2"><h2 className="text-base font-semibold text-primary">Unterlagen</h2><CountPill label={`${current.length} aktuelle Unterlagen`}>{current.length}</CountPill></div>
            {files.length > 0 && <a className="btn-secondary btn-sm" href={`/api/cashbook/${c.id}/zip`} title="Alle Dateien als ZIP herunterladen"><Icon icon={Download} size={14}/>Alle als ZIP</a>}
        </div>
        {notice}
        {groups.length === 0 && <p className="text-sm text-muted">Noch keine Unterlagen vorhanden.</p>}
        {groups.map(group => <div key={group.key} className="space-y-2">
            <h3 className="text-xs font-medium text-muted">{group.title}</h3>
            {group.files.length > 0 && <ul className="divide-y divide-subtle rounded-xl border border-subtle">{group.files.map((f, index) => row(f, { badge: group.key === "form" ? (index === group.files.length - 1 ? <Badge tone="success">Aktuell</Badge> : undefined) : f.kind && KIND_LABELS[f.kind] ? <span className="text-xs text-muted">{KIND_LABELS[f.kind]}</span> : undefined }))}</ul>}
            {group.key === "receipt" && canUpload && <form noValidate action={c.uploadAction} className="space-y-2 rounded-xl border border-dashed border-strong p-3"><p className="text-small text-muted">Quittungen für Geschäftsbedarf hochladen (PDF oder E-Rechnung als XML).</p><div className={UPLOAD_ROW}><FileInput name="file" required accept={RECEIPT_ACCEPT}/><button className="btn-secondary shrink-0" disabled={c.uploadPending || c.dirty}>Quittung hochladen</button></div>{c.uploadState.error && <p role="alert" className="text-sm text-red-700">{c.uploadState.error}</p>}{c.uploadState.success && <p role="status" className="text-sm text-green-700">{c.uploadState.success}</p>}</form>}
        </div>)}
        {earlier.length > 0 && <details className="group/earlier">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-secondary hover:text-primary [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={16} className="text-muted transition-transform duration-fast group-open/earlier:rotate-90"/>Frühere Stände<CountPill>{earlier.length}</CountPill></summary>
            <ul className="mt-2 divide-y divide-subtle rounded-xl border border-subtle bg-neutral-25">{earlier.map(f => row(f, { badge: <span className="text-xs text-muted">Früherer Stand</span> }))}</ul>
        </details>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </section>;
}
