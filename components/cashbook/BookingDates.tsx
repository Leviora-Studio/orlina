// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { cashbookDateBounds } from "@/lib/cashbook/calendar-year";
import { DatePicker } from "@/components/DatePicker";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { transitionCashbookAction } from "@/app/intern/kassenbuch/actions";
import { formatCents } from "@/lib/money";

type Row = { id: number; revision: number; number: string; holder: string; amount: number; title: string };
export function BookingDates({ rows, year }: { rows: Row[]; year:number }) {
  const [dates, setDates] = useState<Record<number, string>>({}), [pending, setPending] = useState(false), [confirm, setConfirm] = useState<Row | null>(null), [error, setError] = useState("");
  const router = useRouter();
  async function save() {
    if (!confirm || pending) return;
    setPending(true); setError("");
    try { const result = await transitionCashbookAction(confirm.id, confirm.revision, "bookingDate", { date: dates[confirm.id] }); if (result.error) setError(result.error); else { setDates(current=>{const next={...current};delete next[confirm.id];return next;}); setConfirm(null); router.refresh(); } }
    catch { setError("Der Buchungstag konnte nicht gespeichert werden. Bitte erneut versuchen."); }
    finally { setPending(false); }
  }
  return <section className="card overflow-visible" data-live-refresh-managed data-live-refresh-dirty={Object.values(dates).some(Boolean)} data-live-refresh-block={pending || !!confirm || Object.values(dates).some(Boolean)}><div className="border-b border-slate-100 p-5"><h2 className="text-base font-semibold text-primary">{rows.length} offene {rows.length === 1 ? "Buchung" : "Buchungen"}</h2></div>{error && <p role="alert" className="p-5 text-sm text-red-700">{error}</p>}<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-slate-500"><tr>{["Buchung", "Kontoinhaber", "Haushaltstitel", "Betrag", "Buchungstag", ""].map((s, i) => <th key={i} className="p-4 font-medium">{s}</th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t border-slate-100"><td className="p-4"><Link href={`/intern/kassenbuch/vorgang/${row.id}`} className="font-semibold text-brand-700">{row.number}</Link></td><td className="p-4">{row.holder}</td><td className="p-4">{row.title}</td><td className="whitespace-nowrap p-4 tabular-nums">{formatCents(row.amount)}</td><td className="min-w-52 p-4"><DatePicker {...cashbookDateBounds(year)} portal ariaLabel={`Buchungstag ${row.number}`} value={dates[row.id] ?? ""} onChange={value => setDates(current => ({ ...current, [row.id]: value }))}/></td><td className="p-4"><button className="btn-primary" disabled={pending || !dates[row.id]} onClick={() => { setError(""); setConfirm(row); }}>Speichern</button></td></tr>)}</tbody></table>{!rows.length && <p className="p-8 text-slate-500">Alle Buchungstage sind eingetragen.</p>}</div><ConfirmDialog open={!!confirm} title="Buchungstag verbindlich speichern" message={`${confirm?.number ?? ""}: ${dates[confirm?.id ?? 0]?.split("-").reverse().join(".") ?? ""}. Das Datum kann anschließend nicht mehr geändert werden.`} confirmLabel="Buchungstag speichern" disabled={pending} error={error} onClose={() => setConfirm(null)} onConfirm={() => void save()}/></section>;
}
