// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { deleteAttachmentAction } from "@/app/intern/card/[id]/actions";
import { FileInput } from "@/components/FileInput";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { uploadReceiptAction } from "@/app/intern/card/[id]/lock-actions";
import { InvoiceInfo } from "@/components/e-invoice/InvoiceInfo";
import { RECEIPT_ACCEPT } from "@/lib/e-invoice/files";
import type { AttachmentInvoice } from "@/components/antrag/Attachments";
import { setReceiptItemsAction } from "@/app/intern/card/[id]/receipt-item-actions";

type ItemOption = { id: number; number: number; annex: "A" | "B"; label: string; productName: string | null };
type Receipt = { id: number; filename: string; mime: string; itemIds?: number[] } & AttachmentInvoice;

/** Kostenpositionen einer Quittung: Vorsortierung der Antragstellenden, hier änderbar. */
function ReceiptItems({ cardId, receipt, options, canAssign }: { cardId: number; receipt: Receipt; options: ItemOption[]; canAssign: boolean }) {
  const router = useRouter();
  const saved = receipt.itemIds ?? [];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number[]>(saved);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const assigned = options.filter((item) => saved.includes(item.id));
  const save = () => startTransition(async () => {
    setError(null);
    const result = await setReceiptItemsAction(cardId, receipt.id, draft);
    if (result.error) { setError(result.error); return; }
    setEditing(false);
    router.refresh();
  });
  if (!editing) return <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
    <span className="text-muted">Kostenposition:</span>
    {assigned.length ? assigned.map((item) => <span key={item.id} className="rounded-md bg-sunken px-1.5 py-0.5 font-medium text-secondary">{item.number}. {item.label}</span>)
      : <span className="text-warning-800">nicht zugeordnet</span>}
    {canAssign && <button type="button" className="ml-1 font-medium text-link hover:underline" onClick={() => { setDraft(saved); setEditing(true); }}>Zuordnung ändern</button>}
  </div>;
  return <fieldset disabled={pending} className="mt-2 space-y-2 rounded-lg border border-subtle bg-sunken/40 p-3 text-sm" data-live-refresh-block="true">
    <legend className="sr-only">Kostenpositionen für {receipt.filename}</legend>
    <ul className="space-y-1.5">{options.map((item) => <li key={item.id}>
      <label className="flex cursor-pointer items-start gap-2.5">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600" checked={draft.includes(item.id)} onChange={() => setDraft((list) => list.includes(item.id) ? list.filter((id) => id !== item.id) : [...list, item.id])} />
        <span className="min-w-0"><span className="font-medium text-primary">{item.number}. {item.label}</span>{item.productName && <span className="text-secondary"> – {item.productName}</span>}<span className="text-xs text-muted"> · Anlage {item.annex}</span></span>
      </label>
    </li>)}</ul>
    {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary btn-sm" onClick={() => { setEditing(false); setError(null); }}>Abbrechen</button><button type="button" className="btn-primary btn-sm" onClick={save}>{pending ? "Wird gespeichert …" : "Zuordnung speichern"}</button></div>
  </fieldset>;
}

export function ReceiptSection({ cardId, canUpload, canEdit = false, canAssign = false, itemOptions = [], items }: {
  cardId: number;
  canUpload: boolean;
  canEdit?: boolean;
  /** Board-Schreibrecht: Zuordnung zu Kostenpositionen auch auf gesperrten Karten änderbar. */
  canAssign?: boolean;
  /** Positionen der aktuellen Fassung (nur Portal-Anträge). */
  itemOptions?: ItemOption[];
  items: Receipt[];
}) {
  const [state, action, pending] = useActionState(uploadReceiptAction.bind(null, cardId), {} as { error?: string; success?: string });
  return <section className="card space-y-4 p-5">
    <h2 className="text-lg font-semibold">Quittungen</h2>
    {items.map((a) => <div key={a.id} className="rounded-lg border border-subtle p-3">
      <AttachmentLink id={a.id} filename={a.filename} mime={a.mime} src={`/api/attachment/${a.id}`} editable={false} />
      {a.invoice && <InvoiceInfo invoice={a.invoice} originalHref={a.hasOriginal ? `/api/attachment/${a.id}?original=1` : null} duplicates={a.duplicates} />}
      {itemOptions.length > 0 && <ReceiptItems cardId={cardId} receipt={a} options={itemOptions} canAssign={canAssign} />}
      {canEdit && <div className="mt-2"><DeleteConfirm action={deleteAttachmentAction.bind(null, cardId, a.id)} requireWord={false} buttonLabel="Quittung entfernen" title="Quittung entfernen" message="Diese Quittung für 30 Tage in den Papierkorb des Boards verschieben? Du kannst sie dort wiederherstellen." /></div>}
    </div>)}
    {!items.length && <p className="text-sm text-muted">Noch keine Quittungen vorhanden.</p>}
    {canUpload && <form noValidate action={action} className={UPLOAD_ROW}><FileInput name="file" accept={RECEIPT_ACCEPT} required /><button disabled={pending} className="btn-secondary shrink-0">{pending ? "Wird hochgeladen …" : "Neue Quittung hinzufügen"}</button></form>}
    {canUpload && <p className="text-xs text-muted">PDF oder E-Rechnung (XML). Aus einer XML-Rechnung erzeugt Orlina eine lesbare PDF-Fassung; das Original bleibt gespeichert.</p>}
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    {state.success && <p role="status" className="text-sm text-success-700">{state.success}</p>}
  </section>;
}
