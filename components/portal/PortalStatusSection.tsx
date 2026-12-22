// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Statusseite eines Portal-Antrags: eingereichte Angaben, Fassungen, Bescheid und die
// Aktionen Änderung einreichen / Zurückziehen / Neu stellen (docs/ANTRAGSPORTAL_PLAN.md).
import { useActionState, useState, useTransition } from "react";
import { FileCheck2, FileX2, History, ReceiptText, Undo2 } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { RECEIPT_TITLE_NOTICE } from "@/lib/application-portal/item-plan";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/Modal";
import { ConfirmFooter } from "@/components/ui/ConfirmParts";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { formatCents } from "@/lib/money";
import { startAmendmentAction, startReplacementAction, withdrawAction } from "@/app/antrag/actions";

type View = {
  locked: boolean; version: number; submittedAt: string; pdfPending: boolean;
  applicant: { name: string };
  event: { title: string; date: string; place: string; participants: number | null; description: string };
  locationName: string;
  payee: { holder: string; iban: string; bank: string; reason: string } | null;
  items: { id: number; annex: "A" | "B"; label: string; productName: string | null; requestedCents: number; approvedCents: number | null; budgetTitle: string | null }[];
  totals: { a: { requested: number; approved: number }; b: { requested: number; approved: number }; total: { requested: number; approved: number } };
  versions: { version: number; submittedAt: string; current: boolean; pdf: { id: number; filename: string } | null }[];
  decision: { id: number; filename: string; mime: string; kind: "approved" | "rejected" | null } | null;
  withdrawn: { at: string; reason: string | null } | null;
  canAmend: boolean; amendReason: string | null; canWithdraw: boolean; canReplace: boolean;
};

const date = (value: string) => new Date(value).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long", timeStyle: "short" });

export function PortalStatusSection({ token, view }: { token: string; view: View }) {
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [withdrawState, withdrawFormAction, withdrawing] = useActionState(withdrawAction.bind(null, token), {} as { error?: string });
  const run = (action: () => Promise<{ error?: string }>) => startTransition(async () => { setError(null); const result = await action(); if (result?.error) setError(result.error); });
  const showApproved = view.locked && view.decision?.kind === "approved";
  const withTitles = view.items.some((item) => item.budgetTitle);
  const span = withTitles ? 3 : 2;
  const sumRow = (label: string, requested: number, approved: number) => <div className="flex items-baseline justify-between gap-3"><span>{label}</span><span className="text-right tabular-nums">{formatCents(requested)}{showApproved && <span className="block text-xs font-normal text-secondary">genehmigt {formatCents(approved)}</span>}</span></div>;
  const itemList = (items: View["items"]) => <div className="sm:hidden"><ul className="divide-y divide-subtle border-y border-subtle">{items.map((item) => <li key={item.id} className="flex items-start justify-between gap-3 py-2.5 text-sm"><div className="min-w-0"><p className="break-words">{item.label}</p>{item.productName && <p className="break-words text-xs text-muted">{item.productName}</p>}<p className="mt-0.5 text-xs text-secondary">Anlage {item.annex}{withTitles && <> · Haushaltstitel {item.budgetTitle ?? <span className="text-muted">noch offen</span>}</>}</p></div><div className="shrink-0 text-right tabular-nums"><p>{formatCents(item.requestedCents)}</p>{showApproved && <p className="text-xs font-medium">genehmigt {item.approvedCents == null ? "—" : formatCents(item.approvedCents)}</p>}</div></li>)}</ul>
    <div className="mt-2 space-y-1 text-sm font-semibold">{view.totals.a.requested > 0 && sumRow("Summe Anlage A", view.totals.a.requested, view.totals.a.approved)}{view.totals.b.requested > 0 && sumRow("Summe Anlage B", view.totals.b.requested, view.totals.b.approved)}{sumRow("Gesamt", view.totals.total.requested, view.totals.total.approved)}</div></div>;
  const table = (items: View["items"]) => <div className="hidden overflow-x-auto sm:block"><table className={`w-full text-sm ${withTitles ? "min-w-[34rem]" : "min-w-[22rem]"}`}><thead><tr className="border-b border-subtle text-left text-xs text-muted"><th className="py-2 pr-3">Kostenposition</th><th className="py-2 pr-3">Anlage</th>{withTitles && <th className="py-2 pr-3">Haushaltstitel</th>}<th className="py-2 pr-3 text-right">Beantragt</th>{showApproved && <th className="py-2 text-right">Genehmigt</th>}</tr></thead>
    <tbody>{items.map((item) => <tr key={item.id} className="border-b border-subtle align-top"><td className="py-2 pr-3">{item.label}{item.productName && <span className="block text-xs text-muted">{item.productName}</span>}</td><td className="whitespace-nowrap py-2 pr-3">Anlage {item.annex}</td>{withTitles && <td className="py-2 pr-3 text-secondary">{item.budgetTitle ?? <span className="text-muted">noch offen</span>}</td>}<td className="py-2 pr-3 text-right tabular-nums">{formatCents(item.requestedCents)}</td>{showApproved && <td className="py-2 text-right tabular-nums font-medium">{item.approvedCents == null ? "—" : formatCents(item.approvedCents)}</td>}</tr>)}</tbody>
    <tfoot className="font-semibold">{view.totals.a.requested > 0 && <tr><td colSpan={span} className="pt-2">Summe Anlage A</td><td className="pt-2 pr-3 text-right tabular-nums">{formatCents(view.totals.a.requested)}</td>{showApproved && <td className="pt-2 text-right tabular-nums">{formatCents(view.totals.a.approved)}</td>}</tr>}{view.totals.b.requested > 0 && <tr><td colSpan={span}>Summe Anlage B</td><td className="pr-3 text-right tabular-nums">{formatCents(view.totals.b.requested)}</td>{showApproved && <td className="text-right tabular-nums">{formatCents(view.totals.b.approved)}</td>}</tr>}<tr><td colSpan={span}>Gesamt</td><td className="pr-3 text-right tabular-nums">{formatCents(view.totals.total.requested)}</td>{showApproved && <td className="text-right tabular-nums">{formatCents(view.totals.total.approved)}</td>}</tr></tfoot></table></div>;

  return <div className="space-y-6">
    {view.withdrawn && <div role="status" className="card border-red-200 bg-red-50 p-5 text-sm text-red-900"><p className="flex items-center gap-2 font-semibold"><Icon icon={Undo2} />Zurückgezogen am {date(view.withdrawn.at)}</p>{view.withdrawn.reason && <p className="mt-1">Begründung: {view.withdrawn.reason}</p>}</div>}

    {view.decision && <div className={`card p-5 ${view.decision.kind === "approved" ? "border-green-200 bg-green-50" : "border-red-200 bg-red-50"}`}>
      <p className={`flex items-center gap-2 text-lg font-semibold ${view.decision.kind === "approved" ? "text-green-900" : "text-red-900"}`}><Icon icon={view.decision.kind === "approved" ? FileCheck2 : FileX2} />{view.decision.kind === "approved" ? "Dein Antrag ist angenommen." : "Dein Antrag ist abgelehnt."}</p>
      <p className="mt-2 text-sm"><AttachmentLink id={view.decision.id} filename={view.decision.filename} mime={view.decision.mime} src={`/api/status/${token}/attachment/${view.decision.id}`} label={view.decision.kind === "approved" ? "Antragsannahme herunterladen" : "Antragsablehnung herunterladen"} className="font-medium text-brand-700 underline" /></p>
    </div>}

    <div className="card space-y-4 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-semibold">Deine Angaben</h2><span className="text-xs text-muted">Fassung {view.version} vom {date(view.submittedAt)}</span></div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-medium text-muted">Antragsteller/in</dt><dd>{view.applicant.name}</dd></div>
        <div><dt className="text-xs font-medium text-muted">Standort</dt><dd>{view.locationName}</dd></div>
        <div><dt className="text-xs font-medium text-muted">Antragsgegenstand</dt><dd>{view.event.title}<span className="block text-muted">{[view.event.date && view.event.date.split("-").reverse().join("."), view.event.place].filter(Boolean).join(" · ")}</span></dd></div>
        {view.event.participants ? <div><dt className="text-xs font-medium text-muted">Erwartete Teilnehmerzahl</dt><dd>{view.event.participants}</dd></div> : null}
      </dl>
      <details><summary className="cursor-pointer text-sm font-medium">Beschreibung</summary><p className="mt-2 whitespace-pre-wrap text-sm">{view.event.description}</p></details>
      {itemList(view.items)}{table(view.items)}
      {view.locked ? null : <p className="text-xs text-muted">Die genehmigten Beträge siehst du hier, sobald das Gremium über deinen Antrag entschieden hat.{withTitles ? " Die Haushaltstitel plant das Gremium je Position ein; sie können sich bis zur Entscheidung noch ändern." : ""}</p>}
      {view.items.some((item) => item.annex === "B") && <Callout tone="warning" icon={ReceiptText} title="Wichtig für deine Quittungen">{RECEIPT_TITLE_NOTICE}{withTitles ? " Achte beim Einkauf auf die Haushaltstitel bei den Kostenpositionen und lass dir für jeden Titel eine eigene Quittung geben." : " Das Gremium plant die Haushaltstitel je Position ein; sie erscheinen dann in der Tabelle."}</Callout>}
      {view.payee && <dl className="grid gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-3"><div><dt className="text-xs text-muted">Kontoinhaber</dt><dd>{view.payee.holder}</dd></div><div><dt className="text-xs text-muted">IBAN</dt><dd className="font-mono">{view.payee.iban}</dd></div><div><dt className="text-xs text-muted">Bank</dt><dd>{view.payee.bank}</dd></div></dl>}
      <div className="space-y-1 border-t border-subtle pt-3 text-sm"><p className="text-xs font-medium text-muted">Antrags-PDF</p>
        {view.pdfPending && <p className="text-muted">Das Antrags-PDF wird gerade erstellt. Lade die Seite gleich neu.</p>}
        <ul className="space-y-1">{view.versions.filter((entry) => entry.pdf).map((entry) => <li key={entry.version} className="flex flex-wrap items-center gap-2">{!entry.current && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs">veraltet</span>}<AttachmentLink id={entry.pdf!.id} filename={entry.pdf!.filename} mime="application/pdf" src={`/api/status/${token}/attachment/${entry.pdf!.id}`} className="text-brand-600 hover:underline" /><span className="text-xs text-muted">Fassung {entry.version}</span></li>)}</ul>
      </div>
    </div>

    {!view.withdrawn && !view.locked && <div className="card space-y-4 p-6">
      <h2 className="text-lg font-semibold">Antrag ändern oder zurückziehen</h2>
      {view.canAmend ? <div className="space-y-2"><p className="text-sm text-secondary">Du kannst eine neue Fassung einreichen. Deine bisherigen Angaben sind vorausgefüllt; die alte Fassung bleibt beim Gremium als „veraltet“ sichtbar.</p><button type="button" className="btn-primary" disabled={pending} onClick={() => run(() => startAmendmentAction(token))}><Icon icon={History} />Änderung einreichen</button></div>
        : <p className="text-sm text-secondary">{view.amendReason ?? "Änderungen sind nicht mehr möglich."}</p>}
      {view.canReplace && <div className="space-y-2"><p className="text-sm text-secondary">Du kannst einen neuen Antrag mit deinen bisherigen Angaben anlegen. Dein jetziger Antrag wird erst zurückgezogen, wenn du den neuen verbindlich einreichst.</p><button type="button" className="btn-secondary" disabled={pending} onClick={() => run(() => startReplacementAction(token))}>Zurückziehen und neuen Antrag mit diesen Daten anlegen</button></div>}
      {view.canWithdraw && <div className="border-t border-subtle pt-4"><button type="button" className="btn-danger-outline" onClick={() => setWithdrawOpen(true)}><Icon icon={Undo2} />Antrag zurückziehen</button></div>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>}

    <Modal portal manageFocus open={withdrawOpen} title="Antrag zurückziehen" onClose={() => setWithdrawOpen(false)}>
      <form action={withdrawFormAction} className="space-y-4">
        <p className="text-sm">Dein Antrag wird verbindlich zurückgezogen. Das lässt sich nicht rückgängig machen; danach kannst du nur einen neuen Antrag stellen.</p>
        <label className="block text-sm">Begründung (freiwillig)<textarea name="reason" className="input mt-1 min-h-20" maxLength={1000} /></label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="accepted" className="mt-0.5 h-4 w-4 accent-brand-600" required />Ich ziehe meinen Antrag verbindlich zurück.</label>
        {withdrawState.error && <p role="alert" className="text-sm text-red-700">{withdrawState.error}</p>}
        <ConfirmFooter><button type="button" className="btn-secondary" onClick={() => setWithdrawOpen(false)}>Abbrechen</button><button className="btn-danger" disabled={withdrawing}>{withdrawing ? "Wird zurückgezogen …" : "Verbindlich zurückziehen"}</button></ConfirmFooter>
      </form>
    </Modal>
  </div>;
}
