// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BudgetTitleSelect } from "@/components/BudgetTitleSelect";
import { DatePicker } from "@/components/DatePicker";
import { Modal } from "@/components/Modal";
import { ConfirmFooter } from "@/components/ui/ConfirmParts";
import type { BudgetTitleOption } from "@/lib/budget-title-catalog";
import { cashbookDateBounds, defaultCashbookDate } from "@/lib/cashbook/calendar-year";
import { formatCents, parseEuroToCents } from "@/lib/money";
import { RECEIPT_ACCEPT } from "@/lib/e-invoice/files";
import { postIncomeAction } from "@/app/intern/kassenbuch/actions";

export const INCOME_TITLE_EMPTY = "Keine Einnahmetitel verfügbar. Bitte im Haushaltsplan der zugehörigen Finanzübersicht Einnahmen mit Titelnummer anlegen.";

/**
 * Einnahme buchen: Die Zahlung ist bereits auf dem Konto eingegangen und wird
 * deshalb ohne Anweisung und Unterschriften direkt verbindlich gebucht.
 */
export function IncomeEditor({ bookId, year, titles, maxDocuments }: { bookId: number; year: number; titles: BudgetTitleOption[]; maxDocuments: number }) {
    const router = useRouter();
    const [amount, setAmount] = useState(""), [budgetTitle, setBudgetTitle] = useState(""), [holder, setHolder] = useState(""), [purpose, setPurpose] = useState("");
    const [bookingDate, setBookingDate] = useState(defaultCashbookDate(year)), [files, setFiles] = useState<File[]>([]);
    const [review, setReview] = useState(false), [confirmation, setConfirmation] = useState(""), [pending, setPending] = useState(false), [error, setError] = useState("");
    const cents = parseEuroToCents(amount);
    const dirty = !!(amount || budgetTitle || holder || purpose || files.length);
    const titleLabel = titles.find(option => option.value === budgetTitle)?.label ?? budgetTitle;
    function check() {
        if (cents == null || cents < 1) return setError("Bitte einen gültigen Betrag größer als 0,00 € eingeben.");
        if (!budgetTitle) return setError("Bitte einen Einnahmetitel auswählen.");
        if (!holder.trim()) return setError("Bitte angeben, von wem die Einnahme stammt.");
        if (!bookingDate) return setError("Bitte den Buchungstag auswählen.");
        if (files.length > maxDocuments) return setError(`Bitte höchstens ${maxDocuments} Belege hochladen.`);
        setError(""); setConfirmation(""); setReview(true);
    }
    async function post() {
        if (pending) return;
        setPending(true); setError("");
        try {
            const form = new FormData();
            form.set("amount", amount); form.set("budgetTitle", budgetTitle); form.set("holder", holder); form.set("purpose", purpose); form.set("bookingDate", bookingDate); form.set("confirmation", confirmation);
            for (const file of files) form.append("files", file);
            const result = await postIncomeAction(bookId, {}, form);
            if (result.error) { setError(result.error); return; }
            router.push(result.id ? `/intern/kassenbuch/vorgang/${result.id}` : `/intern/kassenbuch/${bookId}`);
            router.refresh();
        } catch { setError("Die Einnahme konnte nicht gebucht werden. Bitte erneut versuchen."); }
        finally { setPending(false); }
    }
    return <section data-live-refresh-managed data-live-refresh-dirty={dirty} data-live-refresh-block={dirty || pending || review} className="card space-y-5 p-5">
        <p className="rounded-lg bg-success-50 px-4 py-3 text-sm text-success-900">Einnahmen sind bereits auf dem Konto eingegangen. Sie werden ohne Anweisung und Unterschriften direkt verbindlich gebucht und sind danach nur noch über eine Korrekturbuchung änderbar.</p>
        <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="min-w-0 text-sm">Betrag<input className="input mt-1" inputMode="decimal" placeholder="0,00" value={amount} onChange={event => setAmount(event.target.value)}/></label>
            <div className="min-w-0 text-sm"><span>Einnahmetitel</span><div className="mt-1"><BudgetTitleSelect ariaLabel="Einnahmetitel" placeholder="Einnahmetitel auswählen" emptyMessage={INCOME_TITLE_EMPTY} value={budgetTitle} options={titles} onChange={setBudgetTitle}/></div></div>
            <label className="min-w-0 text-sm">Erhalten von<input className="input mt-1" maxLength={200} placeholder="z. B. Hochschule Anhalt" value={holder} onChange={event => setHolder(event.target.value)}/></label>
            <div className="min-w-0 text-sm"><span>Buchungstag (Eingang auf dem Konto)</span><div className="mt-1"><DatePicker {...cashbookDateBounds(year)} portal ariaLabel="Buchungstag" value={bookingDate} onChange={setBookingDate}/></div></div>
            <label className="min-w-0 text-sm sm:col-span-2">Verwendungszweck (optional)<input className="input mt-1" maxLength={1000} placeholder="z. B. Semesterbeiträge Wintersemester" value={purpose} onChange={event => setPurpose(event.target.value)}/></label>
            <div className="min-w-0 text-sm sm:col-span-2"><label htmlFor="income-files">Belege (optional, PDF oder E-Rechnung als XML, höchstens {maxDocuments})</label><input id="income-files" type="file" accept={RECEIPT_ACCEPT} multiple className="mt-1 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:px-3 file:py-2 file:text-sm file:font-medium" onChange={event => setFiles([...(event.target.files ?? [])])}/><p className="mt-1 text-xs text-muted">Zum Beispiel der Kontoauszug. Belege gehören nach dem Buchen unveränderlich zum Vorgang.</p></div>
        </fieldset>
        {error && !review && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-primary" disabled={pending} onClick={check}>Einnahme prüfen und buchen</button></div>
        <Modal portal manageFocus open={review} onClose={() => { if (!pending) setReview(false); }} title="Einnahme verbindlich buchen">
            <div className="space-y-4">
                <p className="text-sm">Die Einnahme wird mit den folgenden Angaben verbindlich gebucht und erhält eine Buchungsnummer. Danach ist sie unveränderlich.</p>
                <dl className="divide-y divide-subtle rounded-lg border border-subtle text-sm">
                    {[["Betrag", cents != null ? `+ ${formatCents(cents)}` : "—"], ["Einnahmetitel", titleLabel], ["Erhalten von", holder.trim()], ["Buchungstag", bookingDate.split("-").reverse().join(".")], ["Verwendungszweck", purpose.trim() || "—"], ["Belege", files.length ? files.map(file => file.name).join(", ") : "Keine"]].map(([label, value]) => <div key={label} className="grid gap-1 px-3 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-3"><dt className="font-medium text-primary">{label}</dt><dd className="break-words">{value}</dd></div>)}
                </dl>
                <label className="block text-sm">Zur Bestätigung BESTÄTIGEN eingeben<input className="input mt-1" value={confirmation} onChange={event => setConfirmation(event.target.value)}/></label>
                {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
                <ConfirmFooter><button type="button" className="btn-secondary" disabled={pending} onClick={() => setReview(false)}>Zurück</button><button type="button" className="btn-primary" disabled={pending || confirmation !== "BESTÄTIGEN"} onClick={() => void post()}>Einnahme verbindlich buchen</button></ConfirmFooter>
            </div>
        </Modal>
    </section>;
}
