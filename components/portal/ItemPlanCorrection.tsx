// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Korrektureintrag für die Einplanung je Position gesperrter Portal-Anträge:
// bisheriger und neuer Stand nebeneinander, Begründung, Prüfung mit BESTÄTIGEN.
// Gespeichert wird über denselben revisionsgeprüften Writer wie ohne Sperre.
import { Modal } from "@/components/Modal";
import { BudgetTitleSelect } from "@/components/BudgetTitleSelect";
import { Select } from "@/components/Select";
import { formatCents } from "@/lib/money";
import type { AccountOption } from "@/lib/accounts";
import type { AccountBudgetCatalogs } from "@/lib/budget-title-catalog";

export type CorrectionItem = { id: number; index: number; label: string; amount: number; before: { accountId: number | null; budgetTitle: string; davonId: number | null } | null };
export type ItemDraft = { accountId: number | null; budgetTitle: string; davonId: number | null };
export type FlatRow = { amount: number; budgetTitle: string; accountId: number | null; davonId?: number | null };
export type Change = { label: string; before: string; after: string };

export function ItemPlanCorrection({ open, review, saving, items, drafts, flat, keptFlat, accounts, catalogs, davonLabels = {}, reason, confirmation, changes, message, accountName, onDraft, onAccount, onToggleFlat, onReason, onConfirmation, onClose, onPreview, onBack, onSave }: {
  open: boolean; review: boolean; saving: boolean;
  items: CorrectionItem[]; drafts: Record<number, ItemDraft>; flat: FlatRow[]; keptFlat: boolean[];
  accounts: AccountOption[]; catalogs: AccountBudgetCatalogs; davonLabels?: Record<number, string>;
  reason: string; confirmation: string; changes: Change[]; message: string;
  accountName: (id: number | null | undefined) => string;
  onDraft: (id: number, draft: ItemDraft) => void; onAccount: (id: number, accountId: number | null) => void; onToggleFlat: (index: number) => void;
  onReason: (value: string) => void; onConfirmation: (value: string) => void;
  onClose: () => void; onPreview: () => void; onBack: () => void; onSave: () => void;
}) {
  const accountOptions = [{ value: "", label: "Konto wählen" }, ...accounts.map((account) => ({ value: String(account.id), label: account.name }))];
  const davonSuffix = (accountId: number | null | undefined, budgetTitle: string, davonId: number | null | undefined) => {
    if (davonId == null) return "";
    const label = catalogs[String(accountId)]?.find((o) => o.value === budgetTitle)?.davon?.find((d) => d.id === davonId)?.label ?? davonLabels[davonId];
    return label ? ` (${label})` : "";
  };
  return <>
    <Modal portal manageFocus open={open && !review} onClose={() => { if (!saving) onClose(); }} title="Einplanung korrigieren" maxWidth="max-w-6xl">
      <div className="space-y-6">
        <p className="text-sm leading-relaxed text-secondary">Die Karte bleibt gesperrt. Korrigiert werden ausschließlich Konto und Haushaltstitel je Position; die eingeplanten Beträge folgen den genehmigten Beträgen. Der bisherige Stand bleibt mit Begründung und Person im Verlauf erhalten.</p>
        <fieldset disabled={saving} className="min-w-0">
          <ol className="divide-y divide-subtle rounded-xl border border-subtle">
            {items.map((item) => {
              const draft = drafts[item.id] ?? { accountId: null, budgetTitle: "", davonId: null };
              const sameTitle = item.before && item.before.accountId === draft.accountId && item.before.budgetTitle === draft.budgetTitle;
              return <li key={item.id} className="grid min-w-0 gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-primary"><span className="tabular-nums text-muted">{item.index + 1}.</span> {item.label}</p>
                  <p className="text-sm tabular-nums text-secondary">{formatCents(item.amount)}</p>
                  <p className="text-xs text-muted">Bisher: {item.before ? `${accountName(item.before.accountId)} · HT ${item.before.budgetTitle}${davonSuffix(item.before.accountId, item.before.budgetTitle, item.before.davonId)}` : "nicht eingeplant"}</p>
                </div>
                <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]">
                  <Select portal searchable ariaLabel={`Konto Position ${item.index + 1}`} value={draft.accountId ? String(draft.accountId) : ""} options={accountOptions} onChange={(value) => onAccount(item.id, value ? Number(value) : null)} />
                  <BudgetTitleSelect ariaLabel={`Haushaltstitel Position ${item.index + 1}`} value={draft.budgetTitle} preservedValue={item.before && item.before.accountId === draft.accountId ? item.before.budgetTitle : undefined} davonId={draft.davonId} preservedDavonId={sameTitle ? item.before?.davonId ?? null : null} preservedDavonLabel={item.before?.davonId != null ? davonLabels[item.before.davonId] : undefined} options={catalogs[String(draft.accountId)] ?? []} onChange={(value) => onDraft(item.id, { ...draft, budgetTitle: value, davonId: value === draft.budgetTitle ? draft.davonId : null })} onDavonChange={(davonId) => onDraft(item.id, { ...draft, davonId })} />
                </div>
              </li>;
            })}
          </ol>
          {flat.length > 0 && <div className="mt-4 space-y-2">
            <h3 className="text-sm font-semibold text-primary">Bisherige Einplanung ohne Positionsbezug</h3>
            <ul className="divide-y divide-subtle rounded-xl border border-subtle">{flat.map((row, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <span className={keptFlat[index] ? "text-secondary" : "text-muted line-through"}>{formatCents(row.amount)} · {accountName(row.accountId)} · HT {row.budgetTitle}{davonSuffix(row.accountId, row.budgetTitle, row.davonId)}</span>
              <button type="button" className="btn-secondary btn-sm" onClick={() => onToggleFlat(index)}>{keptFlat[index] ? "Entfernen" : "Behalten"}</button>
            </li>)}</ul>
          </div>}
        </fieldset>
        <label className="block text-sm font-medium">Begründung (Pflichtfeld)<textarea disabled={saving} rows={3} maxLength={4000} className="input mt-2 font-normal" placeholder="Was wird korrigiert und warum?" value={reason} onChange={(event) => onReason(event.target.value)} /></label>
        {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap justify-end gap-3 border-t border-subtle pt-4">
          <button type="button" disabled={saving} className="btn-secondary" onClick={onClose}>Abbrechen</button>
          <button type="button" disabled={saving} className="btn-primary" onClick={onPreview}>Korrektureintrag prüfen</button>
        </div>
      </div>
    </Modal>
    <Modal portal manageFocus open={open && review} onClose={() => { if (!saving) onBack(); }} title="Korrektureintrag verbindlich bestätigen" maxWidth="max-w-4xl">
      <div className="space-y-5">
        <p className="text-sm text-secondary">Nur die folgenden Angaben ändern sich. Der bisherige Stand bleibt vollständig im Verlauf erhalten.</p>
        <div className="overflow-hidden rounded-lg border border-subtle">
          <div className="hidden grid-cols-3 gap-4 bg-sunken px-4 py-3 text-sm font-semibold sm:grid"><span>Geänderte Angabe</span><span>Vorher</span><span>Nachher</span></div>
          <dl className="divide-y divide-subtle">{changes.map((item, index) => <div key={index} className="grid gap-3 p-4 text-sm sm:grid-cols-3 sm:gap-4"><dt className="font-medium">{item.label}</dt><dd className="min-w-0 break-words text-muted"><span className="mb-1 block text-xs font-medium sm:hidden">Vorher</span>{item.before}</dd><dd className="min-w-0 break-words font-medium text-primary"><span className="mb-1 block text-xs text-muted sm:hidden">Nachher</span>{item.after}</dd></div>)}</dl>
        </div>
        <div className="rounded-lg bg-sunken p-4"><h3 className="text-sm font-semibold">Begründung</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm text-secondary">{reason}</p></div>
        <label className="block text-sm">Zur Bestätigung BESTÄTIGEN eingeben<input disabled={saving} autoComplete="off" className="input mt-2" value={confirmation} onChange={(event) => onConfirmation(event.target.value)} /></label>
        {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap justify-end gap-3 border-t border-subtle pt-4"><button type="button" className="btn-secondary" disabled={saving} onClick={onBack}>Zurück zur Bearbeitung</button><button type="button" className="btn-primary" disabled={saving || confirmation !== "BESTÄTIGEN"} onClick={onSave}>{saving ? "Wird gespeichert …" : "Korrektureintrag anlegen"}</button></div>
      </div>
    </Modal>
  </>;
}
