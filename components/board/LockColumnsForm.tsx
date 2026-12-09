// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useState } from "react";
import { Select } from "@/components/Select";
import { saveLockColumnsAction } from "@/app/intern/board/[id]/einstellungen/lock-actions";

type Status = { id: number; name: string; isLockColumn: boolean; allowsAmendment?: boolean; isReceiptTrigger?: boolean };

/** Spaltenrollen eines Antragsboards (Pflichtspalten, siehe docs/ANTRAGSPORTAL_PLAN.md). */
export function LockColumnsForm({ boardId, statuses, completedStatusId, expiredStatusId = null, rejectedStatusId = null, withdrawnStatusId = null, resubmitStatusId = null, receiptToStatusId = null, receipts = false, issues = [] }: {
    boardId: number;
    statuses: Status[];
    completedStatusId: number | null;
    expiredStatusId?: number | null;
    rejectedStatusId?: number | null;
    withdrawnStatusId?: number | null;
    resubmitStatusId?: number | null;
    receiptToStatusId?: number | null;
    /** Quittungsbereich am Board eingerichtet: Quittungsquellen und -ziel sind dann Pflicht. */
    receipts?: boolean;
    issues?: string[];
}) {
    const [state, action, pending] = useActionState(saveLockColumnsAction.bind(null, boardId), {} as {
        error?: string;
        success?: string;
    });
    const [selected, setSelected] = useState(statuses.filter(s => s.isLockColumn).map(s => s.id));
    const [amendments, setAmendments] = useState(statuses.filter(s => s.allowsAmendment).map(s => s.id));
    const [completed, setCompleted] = useState(completedStatusId ? String(completedStatusId) : "");
    const [expired, setExpired] = useState(expiredStatusId ? String(expiredStatusId) : "");
    const [rejected, setRejected] = useState(rejectedStatusId ? String(rejectedStatusId) : "");
    const [withdrawn, setWithdrawn] = useState(withdrawnStatusId ? String(withdrawnStatusId) : "");
    const [receiptSources, setReceiptSources] = useState(statuses.filter(s => s.isReceiptTrigger).map(s => s.id));
    const [receiptTo, setReceiptTo] = useState(receiptToStatusId ? String(receiptToStatusId) : "");
    const [resubmit, setResubmit] = useState(resubmitStatusId ? String(resubmitStatusId) : "");
    const options = (empty: string) => [{ value: "", label: empty }, ...statuses.map(s => ({ value: String(s.id), label: s.name }))];
    const toggle = (list: number[], id: number, on: boolean) => on ? [...list, id] : list.filter(value => value !== id);
    return <form noValidate action={action} onReset={event => event.preventDefault()} className="space-y-5">
        {issues.length > 0 && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"><p className="font-semibold">Pflichtspalten fehlen</p><ul className="mt-1 list-disc pl-5">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul><p className="mt-2">Bis alle Pflichtspalten zugeordnet sind, sind Antragsportal, Rückzug, Änderungseinreichung und Jahresabschluss für dieses Board gesperrt.</p></div>}
        <p className="text-sm text-slate-600">Karten in Sperrspalten müssen ausdrücklich endgültig gesperrt werden. Erst dann wird der neue Status öffentlich. Bereits gesperrte Karten bleiben beim Verschieben dauerhaft gesperrt.</p>
        <fieldset disabled={pending}><legend className="label">Sperrspalten (mindestens eine)</legend><div className="grid gap-2 sm:grid-cols-2">{statuses.map(s => <label key={s.id} className="flex gap-2 rounded-lg bg-slate-50 p-3 text-sm"><input type="checkbox" name="statusId" value={s.id} checked={selected.includes(s.id)} onChange={e => setSelected(toggle(selected, s.id, e.target.checked))}/>{s.name}</label>)}</div></fieldset>
        <div><label className="label">Abgelehnt</label><Select name="rejectedStatusId" value={rejected} onChange={setRejected} options={options("Spalte wählen")}/><p className="mt-1 text-sm text-slate-500">Muss eine Sperrspalte sein, damit der Ablehnungsbescheid mit der Sperre veröffentlicht wird. Abgelehnte Anträge zählen nicht in den Live-Ausgaben.</p></div>
        <div><label className="label">Zurückgezogen</label><Select name="withdrawnStatusId" value={withdrawn} onChange={setWithdrawn} options={options("Spalte wählen")}/><p className="mt-1 text-sm text-slate-500">Hierhin verschiebst du Anträge, die Antragstellende über ihren Status-Link zurückgezogen haben. Weder Sperr-, Änderungs- noch Quittungsspalte.</p></div>
        <div><label className="label">Verfallen</label><Select name="expiredStatusId" value={expired} onChange={setExpired} options={options("Spalte wählen")}/><p className="mt-1 text-sm text-slate-500">Anträge in dieser Spalte zählen in den Finanzübersichten nicht mehr mit ihrer Einplanung.</p></div>
        <div><label className="label">Zahlungen abgeschlossen</label><Select name="completedStatusId" value={completed} onChange={setCompleted} options={options("Spalte wählen")}/><p className="mt-1 text-sm text-slate-500">In dieser Spalte sind alle Zahlungen des Antrags abgeschlossen.</p></div>
        {receipts && <><fieldset disabled={pending}><legend className="label">Quittungen einreichen (mindestens eine Spalte)</legend><p className="mb-2 text-sm text-slate-500">Steht ein Antrag in einer dieser Spalten, können Antragstellende über ihren Status-Link Quittungen hochladen. Erst das abschließende Einreichen verschiebt die Karte in die Quittungs-Zielspalte.</p><div className="grid gap-2 sm:grid-cols-2">{statuses.map(s => <label key={s.id} className="flex gap-2 rounded-lg bg-slate-50 p-3 text-sm"><input type="checkbox" name="receiptStatusId" value={s.id} checked={receiptSources.includes(s.id)} onChange={e => setReceiptSources(toggle(receiptSources, s.id, e.target.checked))}/>{s.name}</label>)}</div></fieldset>
        <div><label className="label">Quittungs-Zielspalte</label><Select name="receiptToStatusId" value={receiptTo} onChange={setReceiptTo} options={options("Spalte wählen")}/><p className="mt-1 text-sm text-slate-500">Hierhin wandert die Karte, sobald die Quittungen abschließend eingereicht sind.</p></div></>}
        <div><label className="label">Nachreichung (optional)</label><Select name="resubmitStatusId" value={resubmit} onChange={setResubmit} options={options("— keine Nachreichung —")}/><p className="mt-1 text-sm text-slate-500">In dieser Spalte können Antragstellende über ihren Status-Link Dateien nachreichen oder eine geänderte Fassung einreichen. Die Karte wird nach dem Einreichen farblich markiert.</p></div>
        <fieldset disabled={pending}><legend className="label">Änderungseinreichung möglich (optional)</legend><p className="mb-2 text-sm text-slate-500">Steht ein Antrag in einer dieser Spalten, können Antragstellende über ihren Status-Link eine neue Fassung einreichen. Die Nachreichungsspalte zählt automatisch dazu. Ohne Auswahl ist nur noch der Rückzug möglich.</p><div className="grid gap-2 sm:grid-cols-2">{statuses.map(s => <label key={s.id} className="flex gap-2 rounded-lg bg-slate-50 p-3 text-sm"><input type="checkbox" name="amendmentStatusId" value={s.id} checked={amendments.includes(s.id)} onChange={e => setAmendments(toggle(amendments, s.id, e.target.checked))}/>{s.name}</label>)}</div></fieldset>
        <p className="text-sm text-slate-500">Karten mit Buchungen im Kassenbuch können nicht nach „Verfallen“, „Abgelehnt“ oder „Zurückgezogen“ verschoben werden. Ein Antragsboard lässt sich zum Jahresabschluss nur sperren, wenn alle Karten in einer der vier Abschlussspalten stehen.</p>
        <button disabled={pending} className="btn-primary">Speichern</button>{state.error && <p role="alert" className="text-red-700">{state.error}</p>}{state.success && <p role="status" className="text-green-700">{state.success}</p>}</form>;
}
