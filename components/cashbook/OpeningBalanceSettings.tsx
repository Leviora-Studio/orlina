// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { BudgetTitleSelect } from "@/components/BudgetTitleSelect";
import type { BudgetTitleOption } from "@/lib/budget-title-catalog";
import { centsToInput, formatCents } from "@/lib/money";
import { openingBalanceAction } from "@/app/intern/kassenbuch/actions";
import { INCOME_TITLE_EMPTY } from "./IncomeEditor";

/**
 * Anfangsbestand zum 01.01. (Übertrag aus dem Vorjahr). Er ist keine Buchung: Der
 * Überschuss des Vorjahres bleibt als Saldo stehen und ist der Startwert des Kontostands.
 */
export function OpeningBalanceSettings({ id, revision, year, openingBalance, openingBalanceTitle, incomeTitles, previous }: {
    id: number; revision: number; year: number; openingBalance: number | null; openingBalanceTitle: string | null; incomeTitles: BudgetTitleOption[];
    /** Endbestand des vorherigen Kassenbuchs desselben Kontos als Vorschlag. */
    previous: { name: string; year: number; closed: boolean; balance: number } | null;
}) {
    const router = useRouter();
    const format = (cents: number | null) => cents == null ? "" : `${cents < 0 ? "-" : ""}${centsToInput(Math.abs(cents))}`;
    const [amount, setAmount] = useState(format(openingBalance)), [title, setTitle] = useState(openingBalanceTitle ?? ""), [pending, setPending] = useState(false), [message, setMessage] = useState<{ error?: string; success?: string }>({});
    const dirty = amount !== format(openingBalance) || title !== (openingBalanceTitle ?? "");
    async function save() {
        if (pending) return;
        setPending(true); setMessage({});
        try {
            const result = await openingBalanceAction(id, revision, amount, amount.trim() ? title || null : null);
            if (result.error) setMessage({ error: result.error }); else { setMessage({ success: "Gespeichert." }); router.refresh(); }
        } catch { setMessage({ error: "Speichern fehlgeschlagen. Bitte erneut versuchen." }); }
        finally { setPending(false); }
    }
    return <section id="bereich-anfangsbestand" data-settings-section="Anfangsbestand" data-settings-group="Kontostand" data-live-refresh-managed data-live-refresh-dirty={dirty} data-live-refresh-block={dirty || pending} className="card space-y-4 p-5 scroll-mt-20 md:scroll-mt-6">
        <div><h2 className="text-lg font-semibold text-primary">Anfangsbestand</h2><p className="mt-1 text-sm text-secondary">Kontostand zum 01.01.{year}, also der Übertrag aus dem Vorjahr. Der Anfangsbestand ist keine Buchung und erhält keine Buchungsnummer: Er ist der Startwert für den Kontostand dieses Kassenbuchs (Anfangsbestand + Einnahmen − Ausgaben).</p></div>
        {previous && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-neutral-50 px-4 py-3 text-sm"><span>{previous.closed ? "Endbestand" : "Aktueller Kontostand"} von „{previous.name}“ ({previous.year}): <strong className="tabular-nums">{formatCents(previous.balance)}</strong>{!previous.closed && <span className="block text-xs text-muted">Das Vorjahr ist noch nicht gesperrt; der Wert kann sich noch ändern.</span>}</span><button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => setAmount(format(previous.balance))}>Übernehmen</button></div>}
        <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
            <label className="min-w-0 text-sm">Anfangsbestand in €<input className="input mt-1" inputMode="decimal" placeholder="Nicht festgelegt" value={amount} onChange={event => setAmount(event.target.value)}/><span className="mt-1 block text-xs text-muted">Leer lassen, wenn kein Anfangsbestand gilt. Ein negativer Bestand beginnt mit einem Minuszeichen.</span></label>
            <div className="min-w-0 text-sm"><span>Einnahmetitel im Haushaltsplan (optional)</span><div className="mt-1"><BudgetTitleSelect ariaLabel="Einnahmetitel des Anfangsbestands" placeholder="Keinem Einnahmetitel zuordnen" emptyMessage={INCOME_TITLE_EMPTY} value={title} preservedValue={openingBalanceTitle ?? undefined} options={incomeTitles} disabled={!amount.trim()} onChange={setTitle}/></div><span className="mt-1 block text-xs text-muted">Ist der Übertrag im Haushaltsplan als Einnahme eingeplant, zählt der Anfangsbestand in der Finanzübersicht bei diesem Titel als eingegangen.</span></div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3"><button type="button" className="btn-primary" disabled={pending || !dirty} onClick={() => void save()}>Anfangsbestand speichern</button>{message.error && <p role="alert" className="text-sm text-red-700">{message.error}</p>}{message.success && !dirty && <p className="text-sm text-success-700">{message.success}</p>}</div>
    </section>;
}
