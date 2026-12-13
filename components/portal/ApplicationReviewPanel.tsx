// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Antragsinformationen eines Portal-Antrags in der Kartenansicht: eingereichte
// Daten, genehmigte Beträge, Fassungen und Antragsbescheid (docs/ANTRAGSPORTAL_PLAN.md).
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeftRight, ArrowRight, CheckCircle2, ChevronRight, CircleAlert, FileCheck2, FileX2, History, Undo2 } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { Icon } from "@/components/ui/Icon";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";
import { groupIban } from "@/lib/application-portal/model";
import { fillApprovedAmountsAction, generateDecisionAction, markAmendmentSeenAction, setApprovedAmountAction } from "@/app/intern/card/[id]/portal-actions";
import { moveCardAction } from "@/app/intern/board/actions";

type Item = { id: number; annex: "A" | "B"; label: string; productName: string | null; productUrl: string | null; offers: { url: string; priceCents: number }[]; offerReason: string | null; requestedCents: number; approvedCents: number | null };
type Totals = { a: { requested: number; approved: number }; b: { requested: number; approved: number }; total: { requested: number; approved: number }; undecided: number };
export type ReviewPanelProps = {
  cardId: number;
  canEdit: boolean;
  hasCert: boolean;
  locked: boolean;
  payload: { locationName: string; applicant: { name: string; email: string }; event: { title: string; date: string; place: string; participants: number | null; description: string }; payee: { holder: string; iban: string; bank: string; reason: string } | null };
  items: Item[];
  totals: Totals;
  version: { number: number; submittedAt: string; pdfState: string };
  versions: { id: number; number: number; submittedAt: string; supersededAt: string | null; pdfState: string; pdf: { id: number; filename: string } | null; seal: { subject: string; fingerprint: string; compromisedAt: string | null } | null }[];
  decision: { id: number; filename: string; mime: string; signed: boolean; stale: boolean } | null;
  currentDecision: "approved" | "rejected" | null;
  withdrawn: { at: string; reason: string | null; source: string | null; inColumn: boolean; statusId: number | null } | null;
  amendment: { at: string } | null;
  replacedBy: { id: number; number: string | null; title: string }[];
  replaces: { id: number; number: string | null; title: string }[];
};

const date = (value: string) => new Date(value).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
// Aufklappbare Unterbereiche: eigener Chevron statt des nativen Dreiecks (natives <details> bleibt).
const summaryClass = "flex cursor-pointer list-none items-center gap-2 rounded-md text-base font-semibold text-primary focus-visible:shadow-focus focus-visible:outline-none [&::-webkit-details-marker]:hidden";
const day = (value: string) => value ? value.split("-").reverse().join(".") : "—";

function ApprovedInput({ cardId, item, disabled, onSaved }: { cardId: number; item: Item; disabled: boolean; onSaved: (totals: Totals, cents: number | null) => void }) {
  const [text, setText] = useState(centsToInput(item.approvedCents));
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  const [message, setMessage] = useState("");
  const saved = useRef(item.approvedCents);
  useEffect(() => { if (item.approvedCents !== saved.current) { saved.current = item.approvedCents; setText(centsToInput(item.approvedCents)); } }, [item.approvedCents]);
  const commit = async () => {
    const cents = text.trim() === "" ? null : parseEuroToCents(text);
    if (text.trim() !== "" && cents == null) { setState("error"); setMessage("Ungültiger Betrag"); return; }
    if (cents === saved.current) return;
    setState("saving");
    const result = await setApprovedAmountAction(cardId, item.id, cents);
    if ("error" in result && result.error) { setState("error"); setMessage(result.error); return; }
    saved.current = cents; setState("idle"); setMessage("");
    if ("totals" in result && result.totals) onSaved(result.totals, cents);
    setText(centsToInput(cents));
  };
  return <div className="min-w-[7rem]"><input aria-label={`Genehmigter Betrag ${item.label}`} inputMode="decimal" disabled={disabled} className="input h-9 text-right tabular-nums" placeholder="offen" value={text} onChange={(event) => { setText(event.target.value); setState("idle"); }} onBlur={() => void commit()} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void commit(); } }} />
    {state === "saving" && <span className="text-xs text-muted">Speichert …</span>}{state === "error" && <span role="alert" className="text-xs text-red-700">{message}</span>}</div>;
}

export function ApplicationReviewPanel(props: ReviewPanelProps) {
  const router = useRouter();
  const [items, setItems] = useState(props.items);
  const [totals, setTotals] = useState(props.totals);
  const [error, setError] = useState<string | null>(null);
  const [confirmFill, setConfirmFill] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<"approved" | "rejected" | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => { setItems(props.items); setTotals(props.totals); }, [props.items, props.totals]);
  const editable = props.canEdit && !props.locked && !props.withdrawn;
  const a = items.filter((item) => item.annex === "A"), b = items.filter((item) => item.annex === "B");
  const run = (action: () => Promise<{ error?: string } | object>) => startTransition(async () => { setError(null); const result = await action(); if ("error" in result && result.error) setError(result.error as string); router.refresh(); });
  const fill = () => { const filled = items.some((item) => item.approvedCents != null && item.approvedCents !== item.requestedCents); if (filled) setConfirmFill(true); else run(() => fillApprovedAmountsAction(props.cardId, false)); };
  const decide = (decision: "approved" | "rejected") => { if (props.decision) setConfirmDecision(decision); else run(() => generateDecisionAction(props.cardId, decision, false)); };
  const row = (item: Item, index: number, withAnnex: boolean) => <tr key={item.id} className="border-b border-subtle align-top">
    <td className="py-2 pr-2 text-muted">{index + 1}</td>
    <td className="py-2 pr-3">{item.label}{item.productName && <span className="block text-xs text-muted">{item.productName}</span>}</td>
    {withAnnex && <td className="py-2 pr-3 whitespace-nowrap">Anlage {item.annex}</td>}
    <td className="py-2 pr-3 text-right tabular-nums whitespace-nowrap">{formatCents(item.requestedCents)}</td>
    <td className="py-2 text-right">{editable ? <ApprovedInput cardId={props.cardId} item={item} disabled={pending} onSaved={(next, cents) => { setTotals(next); setItems((list) => list.map((entry) => entry.id === item.id ? { ...entry, approvedCents: cents } : entry)); }} /> : <span className="tabular-nums">{item.approvedCents == null ? "offen" : formatCents(item.approvedCents)}</span>}</td>
  </tr>;
  const subtotal = (label: string, values: { requested: number; approved: number }, span: number) => <tr className="font-semibold"><td colSpan={span} className="pt-2">{label}</td><td className="pt-2 pr-3 text-right tabular-nums">{formatCents(values.requested)}</td><td className={`pt-2 text-right tabular-nums ${values.approved !== values.requested ? "text-amber-700" : ""}`}>{formatCents(values.approved)}</td></tr>;
  const table = (list: Item[], withAnnex: boolean, footer: React.ReactNode) => <div className="overflow-x-auto"><table className="w-full min-w-[30rem] text-sm"><thead><tr className="border-b border-subtle text-left text-xs text-muted"><th className="py-2 pr-2">Nr.</th><th className="py-2 pr-3">Antragsgegenstand</th>{withAnnex && <th className="py-2 pr-3">Anlage</th>}<th className="py-2 pr-3 text-right">Beantragt</th><th className="py-2 text-right">Genehmigt</th></tr></thead><tbody>{list.map((item, index) => row(item, index, withAnnex))}</tbody><tfoot>{footer}</tfoot></table></div>;
  const current = props.versions.find((entry) => !entry.supersededAt);

  const notice = (text: React.ReactNode, action?: React.ReactNode) => <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"><div className="min-w-0">{text}</div>{action && <div className="shrink-0">{action}</div>}</div>;

  return <section className="card space-y-5 p-5" aria-label="Antragsinformationen">
    <header className="space-y-1">
      <h2 className="text-lg font-semibold text-primary">Antragsinformationen</h2>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted">
        <span>Fassung {props.version.number} · eingereicht {date(props.version.submittedAt)}</span>
        {props.replaces.map((entry) => <span key={`replaces-${entry.id}`} className="inline-flex items-center gap-1.5"><Icon icon={ArrowLeftRight} size={14} className="shrink-0" /><span>Ersetzt <Link className="text-link hover:underline" href={`/intern/card/${entry.id}`}>Antrag {entry.number ?? `#${entry.id}`}</Link> (dort zurückgezogen).</span></span>)}
        {props.replacedBy.map((entry) => <span key={`replaced-${entry.id}`} className="inline-flex items-center gap-1.5"><Icon icon={ArrowRight} size={14} className="shrink-0" /><span>Ersetzt durch <Link className="text-link hover:underline" href={`/intern/card/${entry.id}`}>Antrag {entry.number ?? `#${entry.id}`}</Link>.</span></span>)}
      </p>
    </header>

    {(props.withdrawn || props.amendment) && <div className="space-y-3">
      {props.withdrawn && !props.withdrawn.inColumn && <Callout tone="danger" icon={Undo2} role="alert">{notice(<>
        <p className="font-semibold">Antrag zurückgezogen am {date(props.withdrawn.at)}</p>
        <p className="mt-0.5">{props.withdrawn.reason ? `Begründung: ${props.withdrawn.reason}` : "Ohne Begründung."}</p>
      </>, props.canEdit && props.withdrawn.statusId != null && <button type="button" className="btn-danger btn-wrap" disabled={pending} onClick={() => run(async () => { await moveCardAction(props.cardId, props.withdrawn!.statusId!, []); return {}; })}>In Spalte „Zurückgezogen“ verschieben</button>)}</Callout>}
      {props.withdrawn?.inColumn && <Callout tone="neutral" icon={Undo2}>Vom Antragsteller zurückgezogen am {date(props.withdrawn.at)}{props.withdrawn.reason ? ` – ${props.withdrawn.reason}` : ""}.</Callout>}
      {props.amendment && <Callout tone="info" icon={History}>{notice(<>
        <p className="font-semibold">Neue Fassung {props.version.number} eingegangen am {date(props.amendment.at)}.</p>
        <p className="mt-0.5">Die Daten unten zeigen den neuen Stand.</p>
      </>, props.canEdit && <button type="button" className="btn-secondary btn-wrap" disabled={pending} onClick={() => run(() => markAmendmentSeenAction(props.cardId))}>Als gesehen markieren</button>)}</Callout>}
    </div>}

    <details open className="group border-t border-subtle pt-4"><summary className={summaryClass}><Icon icon={ChevronRight} className="shrink-0 text-muted transition-transform duration-fast group-open:rotate-90" />Antragsteller/in und Veranstaltung</summary>
      <dl className="mt-3 grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        <div><dt className="text-xs font-medium text-muted">Antragsteller/in</dt><dd className="mt-0.5 text-primary">{props.payload.applicant.name}<span className="block text-muted">{props.payload.applicant.email}</span></dd></div>
        <div><dt className="text-xs font-medium text-muted">Standort</dt><dd className="mt-0.5 text-primary">{props.payload.locationName || "—"}</dd></div>
        <div><dt className="text-xs font-medium text-muted">Veranstaltung</dt><dd className="mt-0.5 text-primary">{props.payload.event.title}<span className="block text-muted">{day(props.payload.event.date)} · {props.payload.event.place}</span></dd></div>
        <div><dt className="text-xs font-medium text-muted">Erwartete Teilnehmerzahl</dt><dd className="mt-0.5 text-primary">{props.payload.event.participants ?? "—"}</dd></div>
        <div className="sm:col-span-2"><dt className="text-xs font-medium text-muted">Beschreibung</dt><dd className="mt-0.5 whitespace-pre-wrap text-primary">{props.payload.event.description}</dd></div>
      </dl>
    </details>

    <div className="space-y-3 border-t border-subtle pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-semibold text-primary">Gesamtübersicht</h3>{editable && <button type="button" className="btn-secondary btn-wrap" disabled={pending} onClick={fill}>Alle beantragten Beträge übernehmen</button>}</div>
      {table(items, true, <>{a.length > 0 && subtotal("Summe Anlage A", totals.a, 3)}{b.length > 0 && subtotal("Summe Anlage B", totals.b, 3)}{subtotal("Gesamt", totals.total, 3)}</>)}
      <p className="text-xs text-muted">Leer = noch nicht entschieden, 0 € = nicht genehmigt. Änderungen werden beim Verlassen des Feldes gespeichert.{totals.undecided > 0 ? ` Noch offen: ${totals.undecided} Position(en).` : ""}</p>
    </div>

    {a.length > 0 && <details className="group rounded-lg border border-subtle p-4"><summary className={summaryClass}><Icon icon={ChevronRight} className="shrink-0 text-muted transition-transform duration-fast group-open:rotate-90" />Anlage A – Kauf auf Rechnung ({a.length})</summary>
      <div className="mt-3 space-y-3">{table(a, false, subtotal("Summe Anlage A", totals.a, 2))}
        {a.map((item, index) => <div key={item.id} className="rounded-md bg-slate-50 p-3 text-sm"><p className="font-medium">{index + 1}. {item.label}{item.productName ? ` – ${item.productName}` : ""}</p>
          {item.productUrl && <p className="break-all"><span className="text-muted">Produkt: </span><a className="text-link underline" href={item.productUrl} target="_blank" rel="noopener noreferrer">{item.productUrl}</a></p>}
          {item.offers.map((offer, offerIndex) => <p key={offerIndex} className="break-all"><span className="text-muted">Vergleichsangebot {offerIndex + 1} ({formatCents(offer.priceCents)}): </span><a className="text-link underline" href={offer.url} target="_blank" rel="noopener noreferrer">{offer.url}</a></p>)}
          {item.offerReason && <p><span className="text-muted">Begründung: </span>{item.offerReason}</p>}</div>)}</div></details>}
    {b.length > 0 && props.payload.payee && <details className="group rounded-lg border border-subtle p-4"><summary className={summaryClass}><Icon icon={ChevronRight} className="shrink-0 text-muted transition-transform duration-fast group-open:rotate-90" />Anlage B – Kauf auf Quittung ({b.length})</summary>
      <div className="mt-3 space-y-3">{table(b, false, subtotal("Summe Anlage B", totals.b, 2))}
        <dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="label">Kontoinhaber</dt><dd>{props.payload.payee.holder}</dd></div><div><dt className="label">IBAN</dt><dd className="font-mono">{groupIban(props.payload.payee.iban)}</dd></div><div><dt className="label">Bank</dt><dd>{props.payload.payee.bank}</dd></div><div><dt className="label">Begründung</dt><dd className="whitespace-pre-wrap">{props.payload.payee.reason}</dd></div></dl></div></details>}

    <div className="space-y-2 border-t border-subtle pt-4"><h3 className="text-base font-semibold text-primary">Eingereichte Fassungen</h3>
      <ul className="space-y-2 text-sm">{props.versions.map((entry) => <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={entry.supersededAt ? "rounded bg-slate-200 px-1.5 py-0.5 text-xs" : "rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800"}>{entry.supersededAt ? "veraltet" : "aktuell"}</span>
        <span>Fassung {entry.number} vom {date(entry.submittedAt)}{entry.supersededAt ? ` · ersetzt am ${date(entry.supersededAt)}` : ""}</span>
        {entry.pdf ? <AttachmentLink id={entry.pdf.id} filename={entry.pdf.filename} mime="application/pdf" src={`/api/attachment/${entry.pdf.id}`} className="text-link underline" /> : <span className="text-muted">{entry.pdfState === "pending" ? "PDF wird erzeugt …" : "kein PDF"}</span>}
        {entry.seal ? entry.seal.compromisedAt ? <span className="text-xs font-medium text-red-700" title={`SHA-256 ${entry.seal.fingerprint}`}><Icon icon={CircleAlert} className="mr-1 inline" />Siegel kompromittiert seit {date(entry.seal.compromisedAt)}</span> : <span className="text-xs text-green-700" title={`SHA-256 ${entry.seal.fingerprint}`}><Icon icon={CheckCircle2} className="mr-1 inline" />Gesiegelt</span> : entry.pdf ? <span className="text-xs text-amber-700">ohne Siegel</span> : null}
      </li>)}</ul>
      {current?.seal && <p className="break-all text-xs text-muted">Siegel: {current.seal.subject}, SHA-256 {current.seal.fingerprint}</p>}
      {current?.seal?.compromisedAt && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">Das Siegelzertifikat der aktuellen Fassung wurde am {date(current.seal.compromisedAt)} als kompromittiert markiert. Die Datei stimmt weiter mit der in Orlina gespeicherten Prüfsumme überein, das Siegel im PDF allein ist aber kein Echtheitsnachweis mehr.</p>}
    </div>

    <div className="space-y-3 border-t border-subtle pt-4">
      <h3 className="text-base font-semibold text-primary">Antragsbescheid</h3>
      {props.decision ? <div className="space-y-2 text-sm">
        <p className="flex flex-wrap items-center gap-2"><Icon icon={props.currentDecision === "approved" ? FileCheck2 : FileX2} className={props.currentDecision === "approved" ? "text-green-700" : "text-red-700"} />
          <AttachmentLink id={props.decision.id} filename={props.decision.filename} mime={props.decision.mime} src={`/api/attachment/${props.decision.id}`} editable={props.canEdit && !props.locked} signOnly hasCert={props.hasCert} className="text-link underline" />
          <span className={props.decision.signed ? "text-xs text-green-700" : "text-xs text-amber-700"}>{props.decision.signed ? "signiert" : "noch nicht signiert"}</span></p>
        {props.decision.stale && <p role="alert" className="flex gap-2 rounded-md bg-amber-50 p-2 text-amber-900"><Icon icon={CircleAlert} className="mt-0.5 shrink-0" />Der Bescheid ist veraltet (Beträge, Hinweis oder Fassung haben sich geändert). Bitte neu erzeugen.</p>}
        <p className="text-xs text-muted">{props.locked ? "Der Bescheid ist für die Antragstellenden über den Status-Link sichtbar." : "Öffne den Bescheid zum Signieren (Signaturbox auf die Unterschriftszeile ziehen). Antragstellende sehen ihn erst nach der Kartensperre."}</p>
      </div> : <p className="text-sm text-muted">Noch kein Bescheid erzeugt.</p>}
      {editable && <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary bg-green-700 hover:bg-green-800" disabled={pending} onClick={() => decide("approved")}><Icon icon={FileCheck2} />Antrag annehmen</button>
        <button type="button" className="btn-danger" disabled={pending} onClick={() => decide("rejected")}><Icon icon={FileX2} />Antrag ablehnen</button>
      </div>}
    </div>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <ConfirmDialog open={confirmFill} title="Beträge überschreiben?" message="Einige Positionen haben bereits einen anderen genehmigten Betrag. Sollen diese mit dem beantragten Betrag überschrieben werden? „Abbrechen“ füllt nur die leeren Felder." confirmLabel="Alle überschreiben" onClose={() => { setConfirmFill(false); run(() => fillApprovedAmountsAction(props.cardId, false)); }} onConfirm={() => { setConfirmFill(false); run(() => fillApprovedAmountsAction(props.cardId, true)); }} />
    <ConfirmDialog open={confirmDecision != null} title="Bestehenden Bescheid ersetzen?" message={`Der bisherige Bescheid wird endgültig gelöscht${props.decision?.signed ? " (einschließlich seiner Signatur)" : ""} und durch eine ${confirmDecision === "approved" ? "Antragsannahme" : "Antragsablehnung"} ersetzt.`} confirmLabel="Ersetzen" onClose={() => setConfirmDecision(null)} onConfirm={() => { const decision = confirmDecision!; setConfirmDecision(null); run(() => generateDecisionAction(props.cardId, decision, true)); }} />
  </section>;
}
