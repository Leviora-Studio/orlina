// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Antragsassistent (docs/ANTRAGSPORTAL_PLAN.md, Abschnitt 2). Jede Änderung wird
// automatisch gespeichert; die Seitenleiste springt direkt zu jedem Schritt.
import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, CircleAlert, Copy, Download, Plus, ReceiptText, Trash2 } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@/components/ui/Icon";
import { Callout } from "@/components/ui/Callout";
import { RECEIPT_TITLE_NOTICE } from "@/lib/application-portal/item-plan";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";
import { FileInput } from "@/components/FileInput";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";
import {
  MAX_ITEMS, STEPS, cheaperOffer, declarationParagraphs, groupIban, invoiceItems, offersRequired, receiptItems, stepIssues, totals, visibleSteps,
  type DraftData, type DraftItem, type StepKey,
} from "@/lib/application-portal/model";
import { replaceStudentCardAction, saveDraftAction, submitDraftAction } from "@/app/antrag/actions";

type Location = { id: number; name: string; thresholdCents: number };
export type WizardProps = {
  token: string;
  initial: { data: DraftData; locationId: number | null; revision: number; hash: string; studentCardName: string | null };
  locations: Location[];
  declarationText: string;
  declarationVersion: number;
  privacyUrl: string | null;
  draftLink: string;
  expiresAt: string;
  mode: "new" | "amendment" | "replacement";
  sourceNumber: string | null;
  showLinkHint: boolean;
};

let idCounter = 0;
const newId = () => `p${Date.now().toString(36)}${(idCounter++).toString(36)}`;

/** Betragseingabe mit eigenem Text, damit Zwischenstände wie „41,9“ erhalten bleiben. */
function AmountInput({ cents, onChange, id, label }: { cents: number | null; onChange: (value: number | null) => void; id: string; label: string }) {
  const [text, setText] = useState(centsToInput(cents));
  const last = useRef(cents);
  useEffect(() => { if (cents !== last.current) { last.current = cents; setText(centsToInput(cents)); } }, [cents]);
  return <div className="relative"><input id={id} aria-label={label} inputMode="decimal" className="input pr-8 text-right tabular-nums" value={text} placeholder="0,00"
    onChange={(event) => { setText(event.target.value); const parsed = parseEuroToCents(event.target.value); last.current = parsed; onChange(parsed); }}
    onBlur={() => { if (last.current != null) setText(centsToInput(last.current)); }} /><span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">€</span></div>;
}

function Field({ label, children, hint, htmlFor }: { label: string; children: React.ReactNode; hint?: string; htmlFor?: string }) {
  return <div><label className="label" htmlFor={htmlFor}>{label}</label>{children}{hint && <p className="mt-1 text-xs text-muted">{hint}</p>}</div>;
}

function Issues({ list }: { list: string[] }) {
  if (!list.length) return null;
  return <ul role="alert" className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">{list.map((issue) => <li key={issue} className="flex gap-2"><Icon icon={CircleAlert} className="mt-0.5 shrink-0" />{issue}</li>)}</ul>;
}

export function ApplicationWizard(props: WizardProps) {
  const { token, locations } = props;
  const [data, setData] = useState<DraftData>(props.initial.data);
  const [locationId, setLocationId] = useState<number | null>(props.initial.locationId);
  const [studentCardName, setStudentCardName] = useState(props.initial.studentCardName);
  const [hash, setHash] = useState(props.initial.hash);
  const [saveState, setSaveState] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [previewedHash, setPreviewedHash] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const steps = visibleSteps(data);
  const firstOpen = useMemo(() => props.mode === "new" ? "person" : "summary", [props.mode]);
  const [step, setStep] = useState<StepKey>(firstOpen as StepKey);
  const revision = useRef(props.initial.revision);
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const latest = useRef({ data, locationId });
  const location = locations.find((row) => row.id === locationId) ?? null;
  const threshold = location?.thresholdCents ?? 3000;
  const issues = stepIssues(data, { hasStudentCard: !!studentCardName, locationValid: !!location, thresholdCents: threshold });
  const sums = totals(data);
  const blocking = steps.filter((key) => !["summary", "preview", "submit"].includes(key)).flatMap((key) => issues[key].map((message) => ({ key, message })));

  const save = useCallback(async () => {
    if (saving.current) await saving.current;
    if (!dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    const run = (async () => {
      const result = await saveDraftAction(token, revision.current, latest.current.data, latest.current.locationId);
      if (result.error) { setSaveState("error"); setSaveError(result.error); dirty.current = true; return; }
      revision.current = result.revision!;
      if (result.hash) setHash(result.hash);
      setSaveError(null);
      setSaveState(dirty.current ? "pending" : "saved");
    })();
    saving.current = run;
    await run;
    saving.current = null;
  }, [token]);

  useEffect(() => {
    if (saveState !== "pending") return;
    const timer = setTimeout(() => void save(), 700);
    return () => clearTimeout(timer);
  }, [saveState, data, locationId, save]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Änderungen gehen sofort in den Speicherpuffer, damit ein direkt folgendes Speichern
  // (z. B. „Bestätigen und weiter“) den neuen Stand schreibt und nichts verloren geht.
  const update = (change: (draft: DraftData) => DraftData) => {
    const next = change(structuredClone(latest.current.data));
    if (!next.holderTouched) next.payee.holder = next.applicant.name;
    latest.current = { ...latest.current, data: next };
    setData(next);
    dirty.current = true;
    setSaveState("pending");
  };
  const updateItem = (id: string, change: (item: DraftItem) => void) => update((draft) => { const item = draft.items.find((entry) => entry.id === id); if (item) change(item); return draft; });
  const go = async (key: StepKey) => { await save(); setStep(key); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const nextOf = (key: StepKey) => steps[steps.indexOf(key) + 1] ?? key;
  const previousOf = (key: StepKey) => steps[Math.max(0, steps.indexOf(key) - 1)];
  const label = (key: StepKey) => STEPS.find((entry) => entry.key === key)?.label ?? key;
  const done = (key: StepKey) => {
    if (key === "preview") return previewedHash === hash;
    if (key === "submit") return false;
    if (key === "summary") return blocking.length === 0;
    if (key === "costs" && !data.items.length) return false;
    if (key === "invoice") return data.invoiceChosen && data.items.length > 0;
    if (key === "receipt") return data.receiptConfirmed;
    return issues[key].length === 0;
  };

  const copyLink = async () => {
    try { await navigator.clipboard.writeText(props.draftLink); setCopied(true); setTimeout(() => setCopied(false), 2000); }
    catch { window.prompt("Entwurfslink kopieren:", props.draftLink); }
  };

  const nav = (next: StepKey, nextLabel = "Weiter", onNext?: () => void) => <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
    {steps.indexOf(step) > 0 ? <button type="button" className="btn-secondary" onClick={() => void go(previousOf(step))}>Zurück</button> : <span />}
    <button type="button" className="btn-primary" onClick={() => { onNext?.(); void go(next); }}>{nextLabel}<Icon icon={ChevronRight} /></button>
  </div>;

  const linkBox = <div className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm text-brand-900">
    <p className="font-semibold">Dein persönlicher Entwurfslink</p>
    <p className="mt-1">Kopiere diesen Link oder speichere das PDF. Damit setzt du deinen Antrag jederzeit fort. Der Entwurf bleibt 30 Tage nach der letzten Änderung gespeichert. Gib den Link nicht weiter.</p>
    <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center"><input readOnly value={props.draftLink} className="input min-w-0 flex-1 font-mono text-xs" onFocus={(event) => event.currentTarget.select()} aria-label="Entwurfslink" />
      <div className="flex gap-2"><button type="button" className="btn-secondary" onClick={() => void copyLink()}><Icon icon={copied ? Check : Copy} />{copied ? "Kopiert" : "Kopieren"}</button><a className="btn-secondary" href={`/antrag/entwurf/${token}/entwurfslink`} target="_blank" rel="noopener"><Icon icon={Download} />PDF</a></div></div>
  </div>;

  const [cardState, cardAction, cardPending] = useActionState(async (previous: { error?: string; success?: string }, form: FormData) => {
    const result = await replaceStudentCardAction(token, previous, form);
    if (result.success) { const file = form.get("student_card"); if (file instanceof File) setStudentCardName(file.name); }
    return result;
  }, {});

  const tables = (withHeading = true) => <div className="space-y-4">
    {withHeading && <h3 className="font-semibold">Gesamtübersicht</h3>}
    <div className="overflow-x-auto"><table className="w-full min-w-[28rem] text-sm"><thead><tr className="border-b border-subtle text-left text-xs text-muted"><th className="py-2 pr-3">Antragsgegenstand</th><th className="py-2 pr-3">Anlage</th><th className="py-2 text-right">Betrag</th></tr></thead>
      <tbody>{data.items.map((item) => <tr key={item.id} className="border-b border-subtle"><td className="py-2 pr-3">{item.label || <span className="text-muted">ohne Bezeichnung</span>}{item.invoice && item.productName ? <span className="block text-xs text-muted">{item.productName}</span> : null}</td><td className="py-2 pr-3">{item.invoice ? "Anlage A" : "Anlage B"}</td><td className="py-2 text-right tabular-nums">{formatCents(item.amountCents ?? 0)}</td></tr>)}</tbody>
      <tfoot className="text-sm font-semibold">{sums.a > 0 && <tr><td className="pt-2" colSpan={2}>Summe Anlage A (Kauf auf Rechnung)</td><td className="pt-2 text-right tabular-nums">{formatCents(sums.a)}</td></tr>}{sums.b > 0 && <tr><td colSpan={2}>Summe Anlage B (Kauf auf Quittung)</td><td className="text-right tabular-nums">{formatCents(sums.b)}</td></tr>}<tr><td colSpan={2}>Gesamtsumme</td><td className="text-right tabular-nums">{formatCents(sums.total)}</td></tr></tfoot></table></div>
  </div>;

  const content = (() => {
    switch (step) {
      case "student_card": return <div className="space-y-5">
        <p className="text-sm text-secondary">Dein Studierendenausweis: <strong>{studentCardName ?? "noch nicht hochgeladen"}</strong>. Er bleibt intern.</p>
        <form action={cardAction} noValidate className="space-y-3"><FileInput name="student_card" accept="application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg" label="Andere Datei auswählen" /><button className="btn-secondary" disabled={cardPending}>{cardPending ? "Wird hochgeladen …" : "Ausweis ersetzen"}</button>{cardState.error && <p role="alert" className="text-sm text-red-700">{cardState.error}</p>}{cardState.success && <p role="status" className="text-sm text-green-700">{cardState.success}</p>}</form>
        {linkBox}
        {nav(nextOf("student_card"))}
      </div>;
      case "person": return <div className="space-y-4">
        <Field label="Name *" htmlFor="w-name"><input id="w-name" className="input" maxLength={200} autoComplete="name" value={data.applicant.name} onChange={(e) => update((d) => { d.applicant.name = e.target.value; return d; })} /></Field>
        <Field label="E-Mail-Adresse *" htmlFor="w-email" hint="Bleibt intern. Wenn aktiviert, bekommst du eine Empfangsbestätigung."><input id="w-email" type="email" className="input" maxLength={254} autoComplete="email" value={data.applicant.email} onChange={(e) => update((d) => { d.applicant.email = e.target.value; return d; })} /></Field>
        <Field label="Standort *" hint="An diesen Standort richtet sich dein Antrag."><Select ariaLabel="Standort" value={locationId ? String(locationId) : ""} onChange={(value) => { const id = Number(value) || null; latest.current = { ...latest.current, locationId: id }; setLocationId(id); dirty.current = true; setSaveState("pending"); }} options={locations.map((row) => ({ value: String(row.id), label: row.name }))} /></Field>
        <Issues list={issues.person} />
        {nav(nextOf("person"))}
      </div>;
      case "event": return <div className="space-y-4">
        <Field label="Veranstaltungstitel *" htmlFor="w-title"><input id="w-title" className="input" maxLength={200} placeholder="z. B. Grillabend am FB5" value={data.event.title} onChange={(e) => update((d) => { d.event.title = e.target.value; return d; })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Datum *"><DatePicker ariaLabel="Datum der Veranstaltung" value={data.event.date} onChange={(value) => update((d) => { d.event.date = value; return d; })} /></Field>
          <Field label="Erwartete Teilnehmerzahl *" htmlFor="w-participants"><input id="w-participants" type="number" min={1} max={1000000} inputMode="numeric" className="input" value={data.event.participants ?? ""} onChange={(e) => update((d) => { const value = Number(e.target.value); d.event.participants = e.target.value === "" || !Number.isSafeInteger(value) ? null : value; return d; })} /></Field>
        </div>
        <Field label="Ort *" htmlFor="w-place"><input id="w-place" className="input" maxLength={200} value={data.event.place} onChange={(e) => update((d) => { d.event.place = e.target.value; return d; })} /></Field>
        <Field label="Beschreibung *" htmlFor="w-description" hint="Was ist geplant, wer profitiert davon und warum braucht es die Mittel?"><textarea id="w-description" className="input min-h-48" maxLength={20000} value={data.event.description} onChange={(e) => update((d) => { d.event.description = e.target.value; return d; })} /></Field>
        <Issues list={issues.event} />
        {nav(nextOf("event"))}
      </div>;
      case "costs": return <div className="space-y-4">
        <p className="text-sm text-secondary">Gib alles an, was du beantragen möchtest, jeweils mit den Kosten. Im nächsten Schritt wählst du aus, was der StuRa auf Rechnung kaufen soll.</p>
        <div className="space-y-2">{data.items.map((item, index) => <div key={item.id} className="grid grid-cols-[1fr_8rem_auto] items-end gap-2">
          <Field label={index === 0 ? "Antragsgegenstand" : ""} htmlFor={`w-label-${item.id}`}><input id={`w-label-${item.id}`} aria-label={`Antragsgegenstand ${index + 1}`} className="input" maxLength={200} placeholder="z. B. Snacks" value={item.label} onChange={(e) => updateItem(item.id, (entry) => { entry.label = e.target.value; })} /></Field>
          <Field label={index === 0 ? "Kosten" : ""}><AmountInput id={`w-amount-${item.id}`} label={`Kosten ${index + 1}`} cents={item.amountCents} onChange={(value) => updateItem(item.id, (entry) => { entry.amountCents = value; })} /></Field>
          <button type="button" className="btn-ghost h-9 w-9 justify-center p-0" aria-label={`Position ${index + 1} entfernen`} onClick={() => update((d) => { d.items = d.items.filter((entry) => entry.id !== item.id); return d; })}><Icon icon={Trash2} /></button>
        </div>)}</div>
        <button type="button" className="btn-secondary" disabled={data.items.length >= MAX_ITEMS} onClick={() => update((d) => { d.items.push({ id: newId(), label: "", amountCents: null, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" }); return d; })}><Icon icon={Plus} />Position hinzufügen</button>
        <p className="text-right text-sm font-semibold tabular-nums">Summe: {formatCents(sums.total)}</p>
        <Issues list={issues.costs} />
        {nav(nextOf("costs"))}
      </div>;
      case "invoice": return <div className="space-y-4">
        <p className="text-sm text-secondary">Welche Antragsgegenstände soll der StuRa <strong>auf Rechnung</strong> kaufen? Alles, was du nicht anhakst, beantragst du auf Quittung (du kaufst selbst und bekommst das Geld erstattet).</p>
        <div className="space-y-2">{data.items.map((item) => <label key={item.id} className="flex items-center justify-between gap-3 rounded-lg border border-subtle p-3 text-sm"><span className="flex items-center gap-3"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={item.invoice} onChange={(e) => updateItem(item.id, (entry) => { entry.invoice = e.target.checked; })} />{item.label || "ohne Bezeichnung"}</span><span className="tabular-nums">{formatCents(item.amountCents ?? 0)}</span></label>)}</div>
        {!data.items.length && <p className="text-sm text-muted">Bitte zuerst die Kostenaufstellung ausfüllen.</p>}
        {nav(nextOf("invoice"), "Weiter", () => update((d) => { d.invoiceChosen = true; d.receiptConfirmed = false; return d; }))}
      </div>;
      case "annex_a": return <div className="space-y-4">
        <p className="text-sm text-secondary">Für alles, was der StuRa auf Rechnung kaufen soll, brauchen wir einen Produktlink. Ab {formatCents(threshold)} je Position brauchst du zusätzlich zwei Vergleichsangebote mit Link und Preis.</p>
        {invoiceItems(data).map((item) => {
          const needsOffers = offersRequired(item, threshold);
          return <fieldset key={item.id} className="space-y-3 rounded-lg border border-subtle p-4">
            <legend className="px-1 font-semibold">{item.label || "ohne Bezeichnung"}</legend>
            <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
              <Field label="Genauer Produktname (optional)" htmlFor={`w-product-${item.id}`}><input id={`w-product-${item.id}`} className="input" maxLength={200} placeholder="z. B. Catan Basisspiel" value={item.productName} onChange={(e) => updateItem(item.id, (entry) => { entry.productName = e.target.value; })} /></Field>
              <Field label="Preis" hint="Ändert auch die Kostenaufstellung."><AmountInput id={`w-price-${item.id}`} label={`Preis ${item.label}`} cents={item.amountCents} onChange={(value) => updateItem(item.id, (entry) => { entry.amountCents = value; })} /></Field>
            </div>
            <Field label="Produktlink *" htmlFor={`w-url-${item.id}`}><input id={`w-url-${item.id}`} type="url" className="input" maxLength={2000} placeholder="https://…" value={item.productUrl} onChange={(e) => updateItem(item.id, (entry) => { entry.productUrl = e.target.value; })} /></Field>
            {needsOffers && <div className="space-y-3 rounded-lg bg-slate-50 p-3">
              <p className="text-sm font-medium">Vergleichsangebote (ab {formatCents(threshold)} erforderlich)</p>
              {[0, 1].map((index) => <div key={index} className="grid gap-2 sm:grid-cols-[1fr_9rem]">
                <Field label={`Vergleichsangebot ${index + 1}: Link *`} htmlFor={`w-offer-${item.id}-${index}`}><input id={`w-offer-${item.id}-${index}`} type="url" className="input" maxLength={2000} placeholder="https://…" value={item.offers[index]?.url ?? ""} onChange={(e) => updateItem(item.id, (entry) => { while (entry.offers.length <= index) entry.offers.push({ url: "", priceCents: null }); entry.offers[index].url = e.target.value; })} /></Field>
                <Field label="Preis *"><AmountInput id={`w-offer-price-${item.id}-${index}`} label={`Preis Vergleichsangebot ${index + 1}`} cents={item.offers[index]?.priceCents ?? null} onChange={(value) => updateItem(item.id, (entry) => { while (entry.offers.length <= index) entry.offers.push({ url: "", priceCents: null }); entry.offers[index].priceCents = value; })} /></Field>
              </div>)}
              {cheaperOffer(item) && <Field label="Ein Vergleichsangebot ist günstiger. Warum nimmst du das gewählte Produkt? *" htmlFor={`w-reason-${item.id}`}><input id={`w-reason-${item.id}`} className="input" maxLength={2000} placeholder="z. B. schnellere Lieferung" value={item.offerReason} onChange={(e) => updateItem(item.id, (entry) => { entry.offerReason = e.target.value; })} /></Field>}
            </div>}
          </fieldset>;
        })}
        <Issues list={issues.annex_a} />
        {nav(nextOf("annex_a"))}
      </div>;
      case "receipt": return <div className="space-y-4">
        <p className="text-sm text-secondary">Folgende Antragsgegenstände sind noch offen. Sie werden <strong>auf Quittung</strong> beantragt: Du kaufst selbst und reichst die Quittungen später über deinen Status-Link ein.</p>
        <ul className="divide-y divide-subtle rounded-lg border border-subtle">{receiptItems(data).map((item) => <li key={item.id} className="flex justify-between gap-3 p-3 text-sm"><span>{item.label || "ohne Bezeichnung"}</span><span className="tabular-nums">{formatCents(item.amountCents ?? 0)}</span></li>)}</ul>
        <p className="text-right text-sm font-semibold tabular-nums">Summe Kauf auf Quittung: {formatCents(sums.b)}</p>
        <Callout tone="warning" icon={ReceiptText} title="Wichtig für deine Quittungen">{RECEIPT_TITLE_NOTICE} Das Gremium ordnet jedem Gegenstand einen Haushaltstitel zu; du siehst die Zuordnung später auf deiner Statusseite. Kaufe Gegenstände verschiedener Titel getrennt ein und lass dir jeweils eine eigene Quittung geben.</Callout>
        <div className="flex flex-wrap justify-between gap-3 border-t border-subtle pt-5">
          <button type="button" className="btn-secondary" onClick={() => void go("invoice")}>Auswahl für Rechnungskauf ändern</button>
          <button type="button" className="btn-primary" onClick={() => { update((d) => { d.receiptConfirmed = true; return d; }); void go(nextOf("receipt")); }}>Bestätigen und weiter<Icon icon={ChevronRight} /></button>
        </div>
      </div>;
      case "annex_b": return <div className="space-y-4">
        <p className="text-sm text-secondary">Wohin sollen wir die Erstattung für den Kauf auf Quittung überweisen? Der Betrag ({formatCents(sums.b)}) ergibt sich aus deinen Positionen.</p>
        <Field label="Kontoinhaber *" htmlFor="w-holder"><input id="w-holder" className="input" maxLength={200} value={data.payee.holder} onChange={(e) => update((d) => { d.payee.holder = e.target.value; d.holderTouched = true; return d; })} /></Field>
        <Field label="IBAN *" htmlFor="w-iban"><input id="w-iban" className="input font-mono" maxLength={42} autoComplete="off" value={groupIban(data.payee.iban)} onChange={(e) => update((d) => { d.payee.iban = e.target.value.toUpperCase().replace(/\s+/g, ""); return d; })} /></Field>
        <Field label="Bank *" htmlFor="w-bank"><input id="w-bank" className="input" maxLength={200} value={data.payee.bank} onChange={(e) => update((d) => { d.payee.bank = e.target.value; return d; })} /></Field>
        <Field label="Begründung für den Kauf auf Quittung *" htmlFor="w-reason"><textarea id="w-reason" className="input min-h-24" maxLength={2000} placeholder="z. B. Einkauf im stationären Handel" value={data.payee.reason} onChange={(e) => update((d) => { d.payee.reason = e.target.value; return d; })} /></Field>
        <Issues list={issues.annex_b} />
        {nav(nextOf("annex_b"))}
      </div>;
      case "summary": return <div className="space-y-5">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div><dt className="label">Antragsteller/in</dt><dd>{data.applicant.name || "—"}<span className="block text-muted">{data.applicant.email}</span></dd></div>
          <div><dt className="label">Standort</dt><dd>{location?.name ?? "—"}</dd></div>
          <div><dt className="label">Veranstaltung</dt><dd>{data.event.title || "—"}<span className="block text-muted">{data.event.date ? data.event.date.split("-").reverse().join(".") : ""}{data.event.place ? ` · ${data.event.place}` : ""}{data.event.participants ? ` · ${data.event.participants} Personen erwartet` : ""}</span></dd></div>
          <div><dt className="label">Studierendenausweis</dt><dd>{studentCardName ?? "—"}</dd></div>
        </dl>
        {tables()}
        {blocking.length > 0 ? <div className="space-y-2"><p className="text-sm font-semibold text-amber-900">Bitte noch vervollständigen:</p><ul className="space-y-1 text-sm">{blocking.map((issue) => <li key={`${issue.key}-${issue.message}`}><button type="button" className="text-left text-link underline" onClick={() => void go(issue.key)}>{label(issue.key)}: {issue.message}</button></li>)}</ul></div> : null}
        <div className="flex flex-wrap justify-between gap-3 border-t border-subtle pt-5"><button type="button" className="btn-secondary" onClick={() => void go(previousOf("summary"))}>Zurück</button><button type="button" className="btn-primary" disabled={blocking.length > 0} onClick={() => void go("preview")}>Antrag prüfen<Icon icon={ChevronRight} /></button></div>
      </div>;
      case "preview": return <div className="space-y-4">
        <p className="text-sm text-secondary">So sieht dein Antrag als PDF aus. Prüfe alle Angaben sorgfältig.</p>
        <div className="flex flex-wrap gap-3"><button type="button" className="btn-secondary" onClick={() => void go("summary")}>Angaben ändern</button><button type="button" className="btn-primary" disabled={blocking.length > 0 || saveState !== "saved"} onClick={() => { setPreviewedHash(hash); void go("submit"); }}>Angaben sind korrekt<Icon icon={ChevronRight} /></button></div>
        {blocking.length > 0 ? <Issues list={blocking.map((issue) => issue.message)} /> : saveState === "saved"
          ? <object key={hash} data={`/antrag/entwurf/${token}/vorschau?h=${hash}`} type="application/pdf" className="h-[75vh] w-full rounded-lg border border-subtle"><p className="p-4 text-sm">Die Vorschau lässt sich hier nicht anzeigen. <a className="text-link underline" href={`/antrag/entwurf/${token}/vorschau?h=${hash}`} target="_blank" rel="noopener">PDF öffnen</a></p></object>
          : <p className="text-sm text-muted">Wird gespeichert …</p>}
        <p className="text-xs text-muted">Auf dem Handy? <a className="text-link underline" href={`/antrag/entwurf/${token}/vorschau?h=${hash}`} target="_blank" rel="noopener">PDF in neuem Tab öffnen</a></p>
      </div>;
      case "submit": {
        const ready = previewedHash === hash && blocking.length === 0 && saveState === "saved";
        return <div className="space-y-5">
          {props.mode === "replacement" && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Mit dem Einreichen ziehst du deinen bisherigen Antrag {props.sourceNumber ?? ""} zurück. Er bleibt beim Gremium als „Zurückgezogen“ sichtbar.</p>}
          <div className="space-y-3 rounded-lg border border-subtle p-4 text-sm leading-relaxed">{declarationParagraphs(props.declarationText, sums.b > 0).map((paragraph, index) => paragraph.startsWith("**") ? <p key={index} className="font-semibold">{paragraph.replace(/\*\*/g, "")}</p> : <p key={index}>{paragraph}</p>)}</div>
          {props.privacyUrl && <p className="text-xs text-muted">Hinweise zum Datenschutz: <a className="text-link underline" href={props.privacyUrl} target="_blank" rel="noopener">Datenschutzerklärung</a></p>}
          {!ready && <Issues list={[previewedHash !== hash ? "Deine Angaben haben sich seit der Prüfung geändert. Bitte prüfe das PDF erneut." : "Bitte zuerst alle Angaben vervollständigen."]} />}
          <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={accepted} disabled={!ready} onChange={(e) => setAccepted(e.target.checked)} /><span>Hiermit bestätige ich, dass meine Angaben korrekt sind, und reiche diesen Antrag verbindlich ein.</span></label>
          {submitError && <p role="alert" className="text-sm text-red-700">{submitError}</p>}
          <div className="flex flex-wrap justify-between gap-3 border-t border-subtle pt-5">
            <button type="button" className="btn-secondary" onClick={() => void go(previewedHash === hash ? "preview" : "summary")}>Zurück</button>
            {accepted && ready && <button type="button" className="btn-primary" disabled={submitting} onClick={async () => {
              setSubmitting(true); setSubmitError(null);
              const result = await submitDraftAction(token, { revision: revision.current, dataHash: hash, declarationVersion: props.declarationVersion, accepted: true });
              if (result?.error) { setSubmitError(result.error); setSubmitting(false); }
            }}>{submitting ? "Wird eingereicht …" : "Verbindlich einreichen"}</button>}
          </div>
        </div>;
      }
    }
  })();

  return <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
    <nav aria-label="Schritte des Antrags" className="lg:sticky lg:top-6 lg:self-start">
      <details className="card p-3 lg:hidden"><summary className="cursor-pointer text-sm font-semibold">Schritt {steps.indexOf(step) + 1} von {steps.length}: {label(step)}</summary><StepList /></details>
      <div className="card hidden p-3 lg:block"><StepList /></div>
      <p className="mt-3 px-1 text-xs text-muted" aria-live="polite">{saveState === "saved" ? "Alle Änderungen gespeichert" : saveState === "error" ? saveError : "Wird gespeichert …"}</p>
    </nav>
    <section className="card min-w-0 space-y-5 p-5 sm:p-7">
      {props.mode === "amendment" && <p className="rounded-lg border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">Du reichst eine neue Fassung deines Antrags {props.sourceNumber ?? ""} ein. Die bisherige Fassung bleibt beim Gremium als „veraltet“ sichtbar.</p>}
      {props.showLinkHint && step !== "student_card" && linkBox}
      <h2 className="text-xl font-semibold text-primary">{label(step)}</h2>
      {saveState === "error" && saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
      {content}
    </section>
  </div>;

  function StepList() {
    return <ol className="mt-2 space-y-1 lg:mt-0">{steps.map((key, index) => <li key={key}><button type="button" aria-current={key === step ? "step" : undefined} onClick={() => void go(key)} className={clsx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", key === step ? "bg-brand-50 font-semibold text-brand-800" : "hover:bg-slate-50")}>
      <span className={clsx("flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px]", done(key) ? "bg-green-600 text-white" : issues[key]?.length && key !== step && steps.indexOf(key) < steps.indexOf(step) ? "bg-amber-500 text-white" : "bg-slate-200 text-slate-700")}>{done(key) ? <Icon icon={Check} className="h-3 w-3" /> : index + 1}</span>{label(key)}</button></li>)}</ol>;
  }
}
