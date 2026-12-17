// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Antragsassistent (docs/ANTRAGSPORTAL_PLAN.md, Abschnitt 2). Jede Änderung wird
// automatisch gespeichert; die Seitenleiste springt direkt zu jedem Schritt.
import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, Copy, Download,
  ExternalLink, FileCheck2, FileText, Link2, Loader2, Pencil, Plus, ReceiptText,
  Send, ShieldCheck, Trash2, X,
} from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@/components/ui/Icon";
import { Badge } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { SaveState, type SaveStatus } from "@/components/ui/SaveState";
import { RECEIPT_TITLE_NOTICE } from "@/lib/application-portal/item-plan";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";
import { FileInput } from "@/components/FileInput";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";
import {
  MAX_ITEMS, REMAINDER_NOTICE, STEPS, cheaperOffer, declarationParagraphs, groupIban, invoiceItems, offersRequired, receiptItems, stepIssues, totals, visibleSteps,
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

function formatIsoDate(value: string): string {
  const datePart = value.slice(0, 10);
  const parts = datePart.split("-");
  return parts.length === 3 ? `${parts[2]}.${parts[1]}.${parts[0]}` : value;
}

const stepLabel = (key: StepKey) => STEPS.find((entry) => entry.key === key)?.label ?? key;

/** Betragseingabe mit eigenem Text, damit Zwischenstände wie „41,9“ erhalten bleiben. */
function AmountInput({ cents, onChange, id, label }: { cents: number | null; onChange: (value: number | null) => void; id: string; label: string }) {
  const [text, setText] = useState(centsToInput(cents));
  const last = useRef(cents);
  useEffect(() => {
    if (cents !== last.current) {
      last.current = cents;
      setText(centsToInput(cents));
    }
  }, [cents]);
  return (
    <div className="relative">
      <input
        id={id}
        aria-label={label}
        inputMode="decimal"
        className="input pr-8 text-right tabular-nums"
        value={text}
        placeholder="0,00"
        onChange={(event) => {
          setText(event.target.value);
          const parsed = parseEuroToCents(event.target.value);
          last.current = parsed;
          onChange(parsed);
        }}
        onBlur={() => {
          if (last.current != null) setText(centsToInput(last.current));
        }}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">€</span>
    </div>
  );
}

function Field({ label, children, hint, htmlFor }: { label?: string; children: React.ReactNode; hint?: string; htmlFor?: string }) {
  return (
    <div className="min-w-0">
      {label ? <label className="label" htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

function StepIssues({ list }: { list: string[] }) {
  if (!list.length) return null;
  return (
    <Callout tone="warning" role="alert" title={list.length === 1 ? "Noch eine Angabe offen" : `Noch ${list.length} Angaben offen`}>
      <ul className="mt-1 space-y-1">
        {list.map((issue) => (
          <li key={issue} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warning-600" aria-hidden />
            <span>{issue}</span>
          </li>
        ))}
      </ul>
    </Callout>
  );
}

type StepStatus = "current" | "done" | "warning" | "todo";

function StepList({
  steps,
  current,
  statuses,
  onSelect,
}: {
  steps: StepKey[];
  current: StepKey;
  statuses: Record<StepKey, StepStatus>;
  onSelect: (key: StepKey) => void;
}) {
  return (
    <ol className="space-y-1">
      {steps.map((key, index) => {
        const status = statuses[key];
        const isCurrent = key === current;
        return (
          <li key={key}>
            <button
              type="button"
              aria-current={isCurrent ? "step" : undefined}
              onClick={() => onSelect(key)}
              className={clsx(
                "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors",
                isCurrent
                  ? "bg-brand-50 font-semibold text-brand-900 ring-1 ring-inset ring-brand-200/80"
                  : "text-secondary hover:bg-sunken/70 hover:text-primary",
              )}
            >
              <span
                className={clsx(
                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums transition-colors",
                  isCurrent
                    ? "bg-brand-600 text-white"
                    : status === "done"
                      ? "bg-success-600 text-white"
                      : status === "warning"
                        ? "bg-warning-500 text-white"
                        : "bg-sunken text-muted ring-1 ring-inset ring-neutral-200",
                )}
              >
                {status === "done" && !isCurrent ? <Icon icon={Check} size={12} /> : index + 1}
              </span>
              <span className="min-w-0 flex-1 truncate">{stepLabel(key)}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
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
  const [linkHintDismissed, setLinkHintDismissed] = useState(false);
  const [revealedSteps, setRevealedSteps] = useState<Set<StepKey>>(() => new Set());
  const [replacementFileReady, setReplacementFileReady] = useState(false);
  const [replacementKey, setReplacementKey] = useState(0);

  const steps = visibleSteps(data);
  const firstOpen = useMemo(() => (props.mode === "new" ? "person" : "summary") as StepKey, [props.mode]);
  const [step, setStep] = useState<StepKey>(firstOpen);

  const revision = useRef(props.initial.revision);
  const dirty = useRef(false);
  const saving = useRef<Promise<void> | null>(null);
  const latest = useRef({ data, locationId });
  const cardRef = useRef<HTMLElement>(null);
  const mobileNavRef = useRef<HTMLDetailsElement>(null);
  const focusItemId = useRef<string | null>(null);

  const location = locations.find((row) => row.id === locationId) ?? null;
  const threshold = location?.thresholdCents ?? 3000;
  const issues = stepIssues(data, { hasStudentCard: !!studentCardName, locationValid: !!location, thresholdCents: threshold });
  const sums = totals(data);
  const blocking = steps
    .filter((key) => key !== "summary" && key !== "preview" && key !== "submit")
    .flatMap((key) => issues[key].map((message) => ({ key, message })));

  const save = useCallback(async () => {
    if (saving.current) await saving.current;
    if (!dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    const run = (async () => {
      try {
        const result = await saveDraftAction(token, revision.current, latest.current.data, latest.current.locationId);
        if (result.error) {
          setSaveState("error");
          setSaveError(result.error);
          dirty.current = true;
          return;
        }
        revision.current = result.revision!;
        if (result.hash) setHash(result.hash);
        setSaveError(null);
        setSaveState(dirty.current ? "pending" : "saved");
      } catch {
        setSaveState("error");
        setSaveError("Verbindung unterbrochen. Deine Angaben bleiben lokal erhalten.");
        dirty.current = true;
      }
    })();
    saving.current = run;
    try {
      await run;
    } finally {
      if (saving.current === run) saving.current = null;
    }
  }, [token]);

  useEffect(() => {
    if (saveState !== "pending") return;
    const timer = setTimeout(() => void save(), 700);
    return () => clearTimeout(timer);
  }, [saveState, data, locationId, save]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  useEffect(() => {
    if (!focusItemId.current) return;
    const el = document.getElementById(`w-label-${focusItemId.current}`);
    focusItemId.current = null;
    el?.focus();
  }, [data.items.length]);

  // Änderungen gehen sofort in den Speicherpuffer, damit ein direkt folgendes Speichern
  // (z. B. „Bestätigen und weiter“) den neuen Stand schreibt und nichts verloren geht.
  const update = (change: (draft: DraftData) => DraftData) => {
    const next = change(structuredClone(latest.current.data));
    if (!next.holderTouched) next.payee.holder = next.applicant.name;
    latest.current = { ...latest.current, data: next };
    setData(next);
    setAccepted(false);
    dirty.current = true;
    setSaveState("pending");
  };

  const updateItem = (id: string, change: (item: DraftItem) => void) =>
    update((draft) => {
      const item = draft.items.find((entry) => entry.id === id);
      if (item) change(item);
      return draft;
    });

  const go = (key: StepKey, options?: { revealTarget?: boolean; revealCurrent?: boolean }) => {
    const fromIndex = steps.indexOf(step);
    const toIndex = steps.indexOf(key);
    const shouldRevealCurrent = options?.revealCurrent ?? toIndex > fromIndex;
    if (shouldRevealCurrent || options?.revealTarget) {
      setRevealedSteps((previous) => {
        const next = new Set(previous);
        if (shouldRevealCurrent) next.add(step);
        if (options?.revealTarget) next.add(key);
        return next;
      });
    }
    if (mobileNavRef.current) mobileNavRef.current.open = false;
    setStep(key);
    void save();
    if (cardRef.current) {
      const rect = cardRef.current.getBoundingClientRect();
      if (rect.top < 16) {
        const targetTop = Math.max(0, window.scrollY + rect.top - 24);
        window.scrollTo({ top: targetTop, behavior: "smooth" });
      }
    }
  };

  const stepIndex = Math.max(0, steps.indexOf(step));
  const nextOf = (key: StepKey) => steps[steps.indexOf(key) + 1] ?? key;
  const previousOf = (key: StepKey) => steps[Math.max(0, steps.indexOf(key) - 1)];

  const isDone = (key: StepKey) => {
    if (key === "preview") return previewedHash === hash;
    if (key === "submit") return false;
    if (key === "summary") return blocking.length === 0;
    if (key === "costs" && !data.items.length) return false;
    if (key === "invoice") return data.invoiceChosen && data.items.length > 0;
    if (key === "receipt") return data.receiptConfirmed;
    return issues[key].length === 0;
  };

  const statuses = Object.fromEntries(
    STEPS.map(({ key }) => {
      if (key === step) return [key, "current" as StepStatus];
      if (isDone(key)) return [key, "done" as StepStatus];
      const idx = steps.indexOf(key);
      const hasWarn = (issues[key]?.length ?? 0) > 0 && (revealedSteps.has(key) || (idx >= 0 && idx < stepIndex));
      return [key, (hasWarn ? "warning" : "todo") as StepStatus];
    }),
  ) as Record<StepKey, StepStatus>;

  const completedCount = steps.filter((key) => isDone(key)).length;
  const progressPercent = Math.round((completedCount / Math.max(1, steps.length)) * 100);

  const saveStatus: SaveStatus =
    saveState === "pending" ? "dirty" : saveState === "saving" ? "saving" : saveState === "error" ? "error" : "saved";

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(props.draftLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Entwurfslink kopieren:", props.draftLink);
    }
  };

  const dismissLinkHint = () => {
    setLinkHintDismissed(true);
    if (typeof window !== "undefined" && window.location.search.includes("neu=")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  };

  const [cardState, cardAction, cardPending] = useActionState(async (previous: { error?: string; success?: string }, form: FormData) => {
    const result = await replaceStudentCardAction(token, previous, form);
    if (result.success) {
      const file = form.get("student_card");
      if (file instanceof File) setStudentCardName(file.name);
      setReplacementFileReady(false);
      setReplacementKey((k) => k + 1);
    }
    return result;
  }, {});

  const stepSubtitle: Record<StepKey, string> = {
    student_card: "Dein Nachweis bleibt intern und ist nur für das zuständige Gremium sichtbar.",
    person: "Kontakt- und Standortangaben für Rückfragen und die richtige Zuständigkeit.",
    event: "Eckdaten und kurze Beschreibung deines Vorhabens.",
    costs: "Liste alle geplanten Ausgaben auf. Im nächsten Schritt wählst du aus, was auf Rechnung bestellt wird.",
    invoice: "Markiere alle Positionen, die der StuRa direkt auf Rechnung kaufen soll.",
    annex_a: `Produktlinks für den Rechnungskauf – ab ${formatCents(threshold)} je Position mit zwei Vergleichsangeboten.`,
    receipt: "Diese Positionen kaufst du selbst und reichst die Quittungen nach Bewilligung ein.",
    annex_b: `Bankverbindung und kurze Begründung für die Erstattung über ${formatCents(sums.b)}.`,
    summary: "Prüfe alle Angaben auf einen Blick, bevor das Antrags-PDF erzeugt wird.",
    preview: "Kontrolliere das fertige Antrags-PDF sorgfältig, bevor du es verbindlich einreichst.",
    submit: "Bestätige die Erklärung und schicke deinen Antrag ab.",
  };

  const footerNav = (next: StepKey, nextLabel = "Weiter", onNext?: () => void) => (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
      {stepIndex > 0 ? (
        <button type="button" className="btn-secondary" onClick={() => go(previousOf(step), { revealCurrent: false })}>
          <Icon icon={ChevronLeft} />
          Zurück
        </button>
      ) : (
        <span />
      )}
      <button
        type="button"
        className="btn-primary"
        onClick={() => {
          onNext?.();
          go(next, { revealCurrent: true });
        }}
      >
        {nextLabel}
        <Icon icon={ChevronRight} />
      </button>
    </div>
  );

  const previewUrl = `/antrag/entwurf/${token}/vorschau?h=${hash}`;
  const expiresFormatted = formatIsoDate(props.expiresAt);
  const showWelcomeLinkBanner = props.showLinkHint && !linkHintDismissed;

  const content = (() => {
    switch (step) {
      case "student_card":
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-subtle bg-sunken/40 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className={clsx(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset",
                    studentCardName
                      ? "bg-success-50 text-success-700 ring-success-200"
                      : "bg-warning-50 text-warning-700 ring-warning-200",
                  )}
                >
                  <Icon icon={studentCardName ? FileCheck2 : CircleAlert} size={18} />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-muted">Aktuell hinterlegte Datei</p>
                  <p className="truncate text-sm font-semibold text-primary">{studentCardName ?? "Noch nicht hochgeladen"}</p>
                </div>
              </div>
              <Badge tone={studentCardName ? "success" : "warning"}>{studentCardName ? "Hinterlegt" : "Fehlt"}</Badge>
            </div>

            <form action={cardAction} noValidate className="space-y-4 rounded-xl border border-dashed border-strong bg-sunken/30 p-5">
              <div>
                <p className="text-sm font-medium text-primary">{studentCardName ? "Studierendenausweis ersetzen" : "Studierendenausweis hochladen"}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {studentCardName
                    ? "Optional – lade nur eine neue Datei hoch, wenn du den bisherigen Nachweis austauschen möchtest (PDF, PNG oder JPG)."
                    : "Erforderlich – lade deinen Studierendenausweis neu hoch (PDF, PNG oder JPG)."}
                </p>
              </div>
              <FileInput
                key={replacementKey}
                name="student_card"
                accept="application/pdf,.pdf,image/png,image/jpeg,.png,.jpg,.jpeg"
                label={studentCardName ? "Neue Datei auswählen" : "Datei auswählen"}
                onSelect={() => setReplacementFileReady(true)}
              />
              {cardState.error && (
                <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-danger-800">
                  <Icon icon={CircleAlert} className="mt-0.5 shrink-0" />
                  {cardState.error}
                </p>
              )}
              {cardState.success && (
                <p role="status" className="flex items-start gap-2 rounded-lg border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-800">
                  <Icon icon={Check} className="mt-0.5 shrink-0" />
                  {cardState.success}
                </p>
              )}
              <div>
                <button className="btn-secondary" disabled={cardPending || !replacementFileReady}>
                  {cardPending ? "Wird hochgeladen …" : studentCardName ? "Ausweis ersetzen" : "Ausweis hochladen"}
                </button>
              </div>
            </form>

            {revealedSteps.has("student_card") && <StepIssues list={issues.student_card} />}
            {footerNav(nextOf("student_card"))}
          </div>
        );

      case "person":
        return (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name *" htmlFor="w-name">
                <input
                  id="w-name"
                  className="input"
                  maxLength={200}
                  autoComplete="name"
                  placeholder="Vor- und Nachname"
                  value={data.applicant.name}
                  onChange={(e) => update((d) => { d.applicant.name = e.target.value; return d; })}
                />
              </Field>
              <Field label="E-Mail-Adresse *" htmlFor="w-email" hint="Bleibt intern. Für Empfangsbestätigung und Rückfragen.">
                <input
                  id="w-email"
                  type="email"
                  className="input"
                  maxLength={254}
                  autoComplete="email"
                  placeholder="name@hochschule.de"
                  value={data.applicant.email}
                  onChange={(e) => update((d) => { d.applicant.email = e.target.value; return d; })}
                />
              </Field>
            </div>
            <Field label="Standort *" hint="An diesen Standort richtet sich dein Antrag.">
              <Select
                ariaLabel="Standort"
                value={locationId ? String(locationId) : ""}
                onChange={(value) => {
                  const id = Number(value) || null;
                  latest.current = { ...latest.current, locationId: id };
                  setLocationId(id);
                  dirty.current = true;
                  setSaveState("pending");
                }}
                options={locations.map((row) => ({ value: String(row.id), label: row.name }))}
              />
            </Field>
            {revealedSteps.has("person") && <StepIssues list={issues.person} />}
            {footerNav(nextOf("person"))}
          </div>
        );

      case "event":
        return (
          <div className="space-y-4">
            <Field label="Veranstaltungstitel *" htmlFor="w-title">
              <input
                id="w-title"
                className="input"
                maxLength={200}
                placeholder="z. B. Grillabend am FB5"
                value={data.event.title}
                onChange={(e) => update((d) => { d.event.title = e.target.value; return d; })}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Datum *">
                <DatePicker
                  ariaLabel="Datum der Veranstaltung"
                  value={data.event.date}
                  onChange={(value) => update((d) => { d.event.date = value; return d; })}
                />
              </Field>
              <Field label="Erwartete Teilnehmerzahl *" htmlFor="w-participants">
                <input
                  id="w-participants"
                  type="number"
                  min={1}
                  max={1000000}
                  inputMode="numeric"
                  placeholder="z. B. 40"
                  className="input tabular-nums"
                  value={data.event.participants ?? ""}
                  onChange={(e) => update((d) => {
                    const value = Number(e.target.value);
                    d.event.participants = e.target.value === "" || !Number.isSafeInteger(value) ? null : value;
                    return d;
                  })}
                />
              </Field>
            </div>
            <Field label="Ort *" htmlFor="w-place">
              <input
                id="w-place"
                className="input"
                maxLength={200}
                placeholder="z. B. Campus Wiese / Gebäude 3, Raum 102"
                value={data.event.place}
                onChange={(e) => update((d) => { d.event.place = e.target.value; return d; })}
              />
            </Field>
            <Field
              label="Beschreibung *"
              htmlFor="w-description"
              hint="Was ist geplant, wer profitiert davon und warum braucht es die Mittel?"
            >
              <textarea
                id="w-description"
                className="input min-h-44"
                maxLength={20000}
                placeholder="Beschreibe kurz Ablauf, Zielgruppe und Zweck der beantragten Mittel …"
                value={data.event.description}
                onChange={(e) => update((d) => { d.event.description = e.target.value; return d; })}
              />
            </Field>
            {revealedSteps.has("event") && <StepIssues list={issues.event} />}
            {footerNav(nextOf("event"))}
          </div>
        );

      case "costs": {
        const addItem = () => {
          const id = newId();
          focusItemId.current = id;
          update((d) => {
            d.items.push({ id, label: "", amountCents: null, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" });
            return d;
          });
        };
        return (
          <div className="space-y-4">
            {data.items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-strong bg-sunken/40 px-5 py-8 text-center">
                <p className="text-sm font-medium text-primary">Noch keine Positionen eingetragen</p>
                <p className="mt-1 text-xs text-muted">Lege für jeden Posten (z. B. Getränke, Snacks, Technik, Deko) eine eigene Position an.</p>
                <button type="button" className="btn-primary mt-4" onClick={addItem}>
                  <Icon icon={Plus} />
                  Erste Position hinzufügen
                </button>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-subtle bg-surface">
                <div className="hidden grid-cols-[minmax(0,1fr)_9.5rem_2.25rem] gap-3 border-b border-subtle bg-sunken/50 px-4 py-2 text-xs font-medium text-muted sm:grid">
                  <span>Antragsgegenstand</span>
                  <span className="text-right">Kosten</span>
                  <span className="sr-only">Entfernen</span>
                </div>
                <div className="divide-y divide-subtle">
                  {data.items.map((item, index) => (
                    <div key={item.id} className="grid grid-cols-1 gap-2.5 p-3.5 sm:grid-cols-[minmax(0,1fr)_9.5rem_2.25rem] sm:items-center sm:gap-3 sm:px-4">
                      <div>
                        <label htmlFor={`w-label-${item.id}`} className="label sm:sr-only">
                          Antragsgegenstand {index + 1}
                        </label>
                        <input
                          id={`w-label-${item.id}`}
                          aria-label={`Antragsgegenstand ${index + 1}`}
                          className="input"
                          maxLength={200}
                          placeholder="z. B. Snacks oder Getränke"
                          value={item.label}
                          onChange={(e) => updateItem(item.id, (entry) => { entry.label = e.target.value; })}
                        />
                      </div>
                      <div className="flex items-end gap-2 sm:contents">
                        <div className="flex-1">
                          <label htmlFor={`w-amount-${item.id}`} className="label sm:sr-only">
                            Kosten {index + 1}
                          </label>
                          <AmountInput
                            id={`w-amount-${item.id}`}
                            label={`Kosten ${index + 1}`}
                            cents={item.amountCents}
                            onChange={(value) => updateItem(item.id, (entry) => { entry.amountCents = value; })}
                          />
                        </div>
                        <button
                          type="button"
                          className="btn-ghost h-9 w-9 shrink-0 justify-center p-0 text-muted hover:text-danger-700"
                          aria-label={`Position ${index + 1} entfernen`}
                          onClick={() => update((d) => { d.items = d.items.filter((entry) => entry.id !== item.id); return d; })}
                        >
                          <Icon icon={Trash2} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle bg-sunken/50 px-4 py-3">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={data.items.length >= MAX_ITEMS}
                    onClick={addItem}
                  >
                    <Icon icon={Plus} />
                    Position hinzufügen
                  </button>
                  <div className="text-right">
                    <span className="text-xs text-muted">Gesamtsumme </span>
                    <span className="text-base font-semibold tabular-nums text-primary">{formatCents(sums.total)}</span>
                  </div>
                </div>
              </div>
            )}
            {revealedSteps.has("costs") && <StepIssues list={issues.costs} />}
            {footerNav(nextOf("costs"))}
          </div>
        );
      }

      case "invoice":
        return (
          <div className="space-y-4">
            <p className="text-sm text-secondary">
              Alles, was du <strong>nicht</strong> anhakst, wird als <strong>Kauf auf Quittung</strong> beantragt (du kaufst selbst und bekommst das Geld erstattet).
            </p>
            {!data.items.length ? (
              <Callout tone="neutral" title="Noch keine Positionen vorhanden">
                Trage zuerst im Schritt „Kostenaufstellung“ deine gewünschten Gegenstände ein.
              </Callout>
            ) : (
              <>
                <div className="space-y-2">
                  {data.items.map((item) => (
                    <label
                      key={item.id}
                      className={clsx(
                        "flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3.5 text-sm transition-colors",
                        item.invoice
                          ? "border-brand-300 bg-brand-50/50 text-primary"
                          : "border-subtle bg-surface text-primary hover:border-strong hover:bg-sunken/30",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 shrink-0 accent-brand-600"
                          checked={item.invoice}
                          onChange={(e) => updateItem(item.id, (entry) => { entry.invoice = e.target.checked; })}
                        />
                        <span className="truncate font-medium">{item.label || <span className="text-muted">ohne Bezeichnung</span>}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2.5">
                        <Badge tone={item.invoice ? "brand" : "neutral"}>{item.invoice ? "Auf Rechnung" : "Auf Quittung"}</Badge>
                        <span className="min-w-[4.5rem] text-right font-medium tabular-nums">{formatCents(item.amountCents ?? 0)}</span>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="grid gap-3 rounded-xl border border-subtle bg-sunken/40 p-4 text-sm sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-secondary">Auf Rechnung (Anlage A)</span>
                    <span className="font-semibold tabular-nums text-primary">{formatCents(sums.a)}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-subtle pt-2 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                    <span className="text-secondary">Auf Quittung (Anlage B)</span>
                    <span className="font-semibold tabular-nums text-primary">{formatCents(sums.b)}</span>
                  </div>
                </div>
              </>
            )}
            {revealedSteps.has("invoice") && <StepIssues list={issues.invoice} />}
            {footerNav(nextOf("invoice"), "Auswahl übernehmen", () =>
              update((d) => {
                d.invoiceChosen = true;
                d.receiptConfirmed = false;
                return d;
              }),
            )}
          </div>
        );

      case "annex_a":
        return (
          <div className="space-y-4">
            {invoiceItems(data).map((item) => {
              const needsOffers = offersRequired(item, threshold);
              return (
                <div key={item.id} className="overflow-hidden rounded-xl border border-subtle bg-surface">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-sunken/50 px-4 py-3">
                    <h3 className="font-semibold text-primary">{item.label || "ohne Bezeichnung"}</h3>
                    <div className="flex items-center gap-2">
                      {needsOffers && <Badge tone="warning">2 Vergleichsangebote nötig</Badge>}
                      <span className="text-sm font-semibold tabular-nums text-primary">{formatCents(item.amountCents ?? 0)}</span>
                    </div>
                  </div>
                  <div className="space-y-4 p-4">
                    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
                      <Field label="Genauer Produktname (optional)" htmlFor={`w-product-${item.id}`}>
                        <input
                          id={`w-product-${item.id}`}
                          className="input"
                          maxLength={200}
                          placeholder="z. B. Catan Basisspiel"
                          value={item.productName}
                          onChange={(e) => updateItem(item.id, (entry) => { entry.productName = e.target.value; })}
                        />
                      </Field>
                      <Field label="Preis" hint="Ändert auch die Kostenaufstellung.">
                        <AmountInput
                          id={`w-price-${item.id}`}
                          label={`Preis ${item.label}`}
                          cents={item.amountCents}
                          onChange={(value) => updateItem(item.id, (entry) => { entry.amountCents = value; })}
                        />
                      </Field>
                    </div>
                    <Field label="Produktlink *" htmlFor={`w-url-${item.id}`}>
                      <input
                        id={`w-url-${item.id}`}
                        type="url"
                        className="input"
                        maxLength={2000}
                        placeholder="https://…"
                        value={item.productUrl}
                        onChange={(e) => updateItem(item.id, (entry) => { entry.productUrl = e.target.value; })}
                      />
                    </Field>
                    {needsOffers && (
                      <div className="space-y-3 rounded-xl border border-subtle bg-sunken/40 p-4">
                        <p className="text-sm font-medium text-primary">Vergleichsangebote (ab {formatCents(threshold)} erforderlich)</p>
                        {[0, 1].map((index) => (
                          <div key={index} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
                            <Field label={`Vergleichsangebot ${index + 1}: Link *`} htmlFor={`w-offer-${item.id}-${index}`}>
                              <input
                                id={`w-offer-${item.id}-${index}`}
                                type="url"
                                className="input"
                                maxLength={2000}
                                placeholder="https://…"
                                value={item.offers[index]?.url ?? ""}
                                onChange={(e) =>
                                  updateItem(item.id, (entry) => {
                                    while (entry.offers.length <= index) entry.offers.push({ url: "", priceCents: null });
                                    entry.offers[index].url = e.target.value;
                                  })
                                }
                              />
                            </Field>
                            <Field label="Preis *">
                              <AmountInput
                                id={`w-offer-price-${item.id}-${index}`}
                                label={`Preis Vergleichsangebot ${index + 1}`}
                                cents={item.offers[index]?.priceCents ?? null}
                                onChange={(value) =>
                                  updateItem(item.id, (entry) => {
                                    while (entry.offers.length <= index) entry.offers.push({ url: "", priceCents: null });
                                    entry.offers[index].priceCents = value;
                                  })
                                }
                              />
                            </Field>
                          </div>
                        ))}
                        {cheaperOffer(item) && (
                          <Field
                            label="Ein Vergleichsangebot ist günstiger. Warum nimmst du das gewählte Produkt? *"
                            htmlFor={`w-reason-${item.id}`}
                          >
                            <input
                              id={`w-reason-${item.id}`}
                              className="input"
                              maxLength={2000}
                              placeholder="z. B. schnellere Lieferung oder geringere Versandkosten"
                              value={item.offerReason}
                              onChange={(e) => updateItem(item.id, (entry) => { entry.offerReason = e.target.value; })}
                            />
                          </Field>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {revealedSteps.has("annex_a") && <StepIssues list={issues.annex_a} />}
            {footerNav(nextOf("annex_a"))}
          </div>
        );

      case "receipt":
        return (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-subtle bg-surface">
              <ul className="divide-y divide-subtle">
                {receiptItems(data).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                    <span className="min-w-0 truncate text-primary">{item.label || <span className="text-muted">ohne Bezeichnung</span>}</span>
                    <span className="shrink-0 font-medium tabular-nums text-primary">{formatCents(item.amountCents ?? 0)}</span>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-3 border-t border-subtle bg-sunken/50 px-4 py-3 text-sm font-semibold">
                <span className="text-secondary">Summe Kauf auf Quittung</span>
                <span className="tabular-nums text-primary">{formatCents(sums.b)}</span>
              </div>
            </div>
            <Callout tone="warning" icon={ReceiptText} title="Wichtig für deine Quittungen">
              {RECEIPT_TITLE_NOTICE} Das Gremium ordnet jedem Gegenstand einen Haushaltstitel zu; du siehst die Zuordnung später auf deiner Statusseite. Kaufe Gegenstände verschiedener Titel getrennt ein und lass dir jeweils eine eigene Quittung geben.
            </Callout>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
              <button type="button" className="btn-secondary" onClick={() => go("invoice", { revealCurrent: false })}>
                <Icon icon={ChevronLeft} />
                Rechnungskauf ändern
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  update((d) => { d.receiptConfirmed = true; return d; });
                  go(nextOf("receipt"), { revealCurrent: true });
                }}
              >
                Bestätigen und weiter
                <Icon icon={ChevronRight} />
              </button>
            </div>
          </div>
        );

      case "annex_b":
        return (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-subtle bg-sunken/40 px-4 py-3 text-sm">
              <span className="text-secondary">Erstattungsbetrag (Kauf auf Quittung)</span>
              <span className="font-semibold tabular-nums text-primary">{formatCents(sums.b)}</span>
            </div>
            <Field label="Kontoinhaber *" htmlFor="w-holder">
              <input
                id="w-holder"
                className="input"
                maxLength={200}
                value={data.payee.holder}
                onChange={(e) => update((d) => { d.payee.holder = e.target.value; d.holderTouched = true; return d; })}
              />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="IBAN *" htmlFor="w-iban" hint="SEPA-Raum, Leerzeichen werden automatisch formatiert.">
                <input
                  id="w-iban"
                  className="input font-mono"
                  maxLength={42}
                  autoComplete="off"
                  placeholder="DE00 0000 0000 0000 0000 00"
                  value={groupIban(data.payee.iban)}
                  onChange={(e) => update((d) => { d.payee.iban = e.target.value.toUpperCase().replace(/\s+/g, ""); return d; })}
                />
              </Field>
              <Field label="Bank *" htmlFor="w-bank">
                <input
                  id="w-bank"
                  className="input"
                  maxLength={200}
                  placeholder="z. B. Sparkasse / Volksbank / ING"
                  value={data.payee.bank}
                  onChange={(e) => update((d) => { d.payee.bank = e.target.value; return d; })}
                />
              </Field>
            </div>
            <Field label="Begründung für den Kauf auf Quittung *" htmlFor="w-reason">
              <textarea
                id="w-reason"
                className="input min-h-24"
                maxLength={2000}
                placeholder="z. B. Einkauf im stationären Handel oder kurzfristige Besorgung vor Ort"
                value={data.payee.reason}
                onChange={(e) => update((d) => { d.payee.reason = e.target.value; return d; })}
              />
            </Field>
            {revealedSteps.has("annex_b") && <StepIssues list={issues.annex_b} />}
            {footerNav(nextOf("annex_b"))}
          </div>
        );

      case "summary":
        return (
          <div className="space-y-5">
            {blocking.length > 0 && (
              <Callout tone="warning" role="alert" title={`Noch ${blocking.length === 1 ? "eine Angabe" : `${blocking.length} Angaben`} zu vervollständigen`}>
                <ul className="mt-1.5 space-y-1">
                  {blocking.map((issue) => (
                    <li key={`${issue.key}-${issue.message}`}>
                      <button
                        type="button"
                        className="text-left font-medium underline decoration-warning-600/60 underline-offset-2 hover:text-warning-950"
                        onClick={() => go(issue.key, { revealTarget: true, revealCurrent: false })}
                      >
                        {stepLabel(issue.key)}: {issue.message}
                      </button>
                    </li>
                  ))}
                </ul>
              </Callout>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-subtle bg-sunken/30 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">Antragsteller:in</span>
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline" onClick={() => go("person", { revealCurrent: false })}>
                    <Icon icon={Pencil} size={12} />Ändern
                  </button>
                </div>
                <p className="mt-1.5 font-medium text-primary">{data.applicant.name || "—"}</p>
                <p className="truncate text-xs text-muted">{data.applicant.email || "Keine E-Mail angegeben"}</p>
                <p className="mt-2 text-xs text-secondary">Standort: <span className="font-medium text-primary">{location?.name ?? "—"}</span></p>
              </div>

              <div className="rounded-xl border border-subtle bg-sunken/30 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">Veranstaltung</span>
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline" onClick={() => go("event", { revealCurrent: false })}>
                    <Icon icon={Pencil} size={12} />Ändern
                  </button>
                </div>
                <p className="mt-1.5 font-medium text-primary">{data.event.title || "—"}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {[
                    data.event.date ? formatIsoDate(data.event.date) : null,
                    data.event.place || null,
                    data.event.participants ? `${data.event.participants} Personen erwartet` : null,
                  ].filter(Boolean).join(" · ") || "Keine weiteren Details"}
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-sunken/30 p-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">Studierendenausweis</span>
                  <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline" onClick={() => go("student_card", { revealCurrent: false })}>
                    <Icon icon={Pencil} size={12} />Ändern
                  </button>
                </div>
                <p className="mt-1.5 truncate font-medium text-primary">{studentCardName ?? "—"}</p>
              </div>

              {sums.b > 0 && (
                <div className="rounded-xl border border-subtle bg-sunken/30 p-4 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold uppercase tracking-wide text-muted">Erstattungskonto</span>
                    <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline" onClick={() => go("annex_b", { revealCurrent: false })}>
                      <Icon icon={Pencil} size={12} />Ändern
                    </button>
                  </div>
                  <p className="mt-1.5 font-medium text-primary">{data.payee.holder || "—"}</p>
                  <p className="truncate font-mono text-xs text-muted">{data.payee.iban ? groupIban(data.payee.iban) : "Keine IBAN"}</p>
                  {data.payee.bank && <p className="truncate text-xs text-secondary">{data.payee.bank}</p>}
                </div>
              )}
            </div>

            <div className="overflow-hidden rounded-xl border border-subtle bg-surface">
              <div className="flex items-center justify-between gap-2 border-b border-subtle bg-sunken/50 px-4 py-2.5">
                <h3 className="text-sm font-semibold text-primary">Kostenübersicht</h3>
                <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline" onClick={() => go("costs", { revealCurrent: false })}>
                  <Icon icon={Pencil} size={12} />Positionen bearbeiten
                </button>
              </div>
              {data.items.length === 0 ? (
                <p className="px-4 py-5 text-sm text-muted">Noch keine Positionen eingetragen.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[26rem] text-sm">
                    <thead>
                      <tr className="border-b border-subtle text-left text-xs text-muted">
                        <th className="px-4 py-2.5 font-medium">Antragsgegenstand</th>
                        <th className="px-4 py-2.5 font-medium">Art</th>
                        <th className="px-4 py-2.5 text-right font-medium">Betrag</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-subtle">
                      {data.items.map((item) => (
                        <tr key={item.id}>
                          <td className="px-4 py-2.5 text-primary">
                            {item.label || <span className="text-muted">ohne Bezeichnung</span>}
                            {item.invoice && item.productName ? <span className="block text-xs text-muted">{item.productName}</span> : null}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge tone={item.invoice ? "brand" : "neutral"}>{item.invoice ? "Anlage A" : "Anlage B"}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-right font-medium tabular-nums text-primary">{formatCents(item.amountCents ?? 0)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="border-t border-subtle bg-sunken/40 text-sm">
                      {sums.a > 0 && (
                        <tr>
                          <td className="px-4 pt-2.5 text-secondary" colSpan={2}>Summe Anlage A (Kauf auf Rechnung)</td>
                          <td className="px-4 pt-2.5 text-right font-medium tabular-nums text-primary">{formatCents(sums.a)}</td>
                        </tr>
                      )}
                      {sums.b > 0 && (
                        <tr>
                          <td className="px-4 pt-1.5 text-secondary" colSpan={2}>Summe Anlage B (Kauf auf Quittung)</td>
                          <td className="px-4 pt-1.5 text-right font-medium tabular-nums text-primary">{formatCents(sums.b)}</td>
                        </tr>
                      )}
                      <tr className="font-semibold text-primary">
                        <td className="px-4 py-3" colSpan={2}>Gesamtsumme</td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatCents(sums.total)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
              <button type="button" className="btn-secondary" onClick={() => go(previousOf("summary"), { revealCurrent: false })}>
                <Icon icon={ChevronLeft} />
                Zurück
              </button>
              <button type="button" className="btn-primary" disabled={blocking.length > 0} onClick={() => go("preview", { revealCurrent: true })}>
                Antrag prüfen
                <Icon icon={ChevronRight} />
              </button>
            </div>
          </div>
        );

      case "preview":
        return (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-subtle bg-sunken/40">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface px-4 py-2.5 text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-secondary">
                  <Icon icon={FileText} size={14} className="text-muted" />
                  Antrags-PDF (Vorschau)
                </span>
                {blocking.length === 0 && saveState === "saved" && (
                  <a className="inline-flex items-center gap-1 font-medium text-link hover:underline" href={previewUrl} target="_blank" rel="noopener">
                    <Icon icon={ExternalLink} size={14} />
                    In neuem Tab öffnen
                  </a>
                )}
              </div>
              <div className="h-[68vh] min-h-[26rem] w-full">
                {blocking.length > 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="text-sm font-medium text-primary">Für die PDF-Vorschau fehlen noch Angaben.</p>
                    <button type="button" className="btn-secondary" onClick={() => go("summary", { revealCurrent: false })}>
                      Zur Gesamtübersicht
                    </button>
                  </div>
                ) : saveState !== "saved" ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-sm text-muted">
                    <Icon icon={Loader2} size={22} className="animate-spin text-brand-600" />
                    <span>Änderungen werden gespeichert und PDF-Vorschau aktualisiert …</span>
                  </div>
                ) : (
                  <object key={hash} data={previewUrl} type="application/pdf" className="h-full w-full">
                    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-secondary">
                      <p>Die PDF-Vorschau kann in diesem Browser nicht direkt eingebettet werden.</p>
                      <a className="btn-secondary" href={previewUrl} target="_blank" rel="noopener">
                        <Icon icon={ExternalLink} />
                        PDF in neuem Tab öffnen
                      </a>
                    </div>
                  </object>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
              <button type="button" className="btn-secondary" onClick={() => go("summary", { revealCurrent: false })}>
                <Icon icon={ChevronLeft} />
                Angaben ändern
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={blocking.length > 0 || saveState !== "saved"}
                onClick={() => {
                  setPreviewedHash(hash);
                  go("submit", { revealCurrent: true });
                }}
              >
                Angaben sind korrekt
                <Icon icon={ChevronRight} />
              </button>
            </div>
          </div>
        );

      case "submit": {
        const ready = previewedHash === hash && blocking.length === 0 && saveState === "saved";
        return (
          <div className="space-y-5">
            {props.mode === "replacement" && (
              <Callout tone="warning" title={`Ersatz für Antrag ${props.sourceNumber ?? ""}`}>
                Mit dem Einreichen ziehst du deinen bisherigen Antrag {props.sourceNumber ?? ""} zurück. Er bleibt beim Gremium als „Zurückgezogen“ sichtbar.
              </Callout>
            )}

            <div className="rounded-xl border border-subtle bg-sunken/30 p-5">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Erklärung zum Antrag</p>
              <div className="space-y-3 text-sm leading-relaxed text-secondary">
                {declarationParagraphs(props.declarationText, sums.b > 0).map((paragraph, index) =>
                  paragraph.startsWith("**") ? (
                    <p key={index} className="font-semibold text-primary">{paragraph.replace(/\*\*/g, "")}</p>
                  ) : (
                    <p key={index}>{paragraph}</p>
                  ),
                )}
              </div>
              {props.privacyUrl && (
                <p className="mt-4 border-t border-subtle pt-3 text-xs text-muted">
                  Hinweise zum Datenschutz:{" "}
                  <a className="text-link underline underline-offset-2" href={props.privacyUrl} target="_blank" rel="noopener">
                    Datenschutzerklärung öffnen
                  </a>
                </p>
              )}
            </div>

            <p className="rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm font-bold leading-relaxed text-danger-700">{REMAINDER_NOTICE}</p>

            {!ready && (
              <Callout tone="warning" role="alert" title="Noch nicht einreichbar">
                {previewedHash !== hash
                  ? "Deine Angaben haben sich seit der Prüfung geändert. Bitte prüfe das PDF im vorherigen Schritt erneut."
                  : "Bitte vervollständige zuerst alle Pflichtangaben in der Gesamtübersicht."}
              </Callout>
            )}

            <label
              className={clsx(
                "flex items-start gap-3 rounded-xl border p-4 text-sm transition-colors",
                !ready
                  ? "cursor-not-allowed border-subtle bg-sunken/40 text-muted"
                  : accepted
                    ? "cursor-pointer border-brand-300 bg-brand-50/50 text-primary"
                    : "cursor-pointer border-subtle bg-surface text-primary hover:border-strong",
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600"
                checked={accepted}
                disabled={!ready}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              <span>Hiermit bestätige ich, dass meine Angaben korrekt sind, und reiche diesen Antrag verbindlich ein.</span>
            </label>

            {submitError && (
              <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger-200 bg-danger-50 px-3.5 py-2.5 text-sm text-danger-800">
                <Icon icon={CircleAlert} className="mt-0.5 shrink-0" />
                {submitError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-subtle pt-5">
              <button
                type="button"
                className="btn-secondary"
                disabled={submitting}
                onClick={() => go(previewedHash === hash ? "preview" : "summary", { revealCurrent: false })}
              >
                <Icon icon={ChevronLeft} />
                Zurück
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!accepted || !ready || submitting}
                onClick={async () => {
                  setSubmitting(true);
                  setSubmitError(null);
                  const result = await submitDraftAction(token, {
                    revision: revision.current,
                    dataHash: hash,
                    declarationVersion: props.declarationVersion,
                    accepted: true,
                  });
                  if (result?.error) {
                    setSubmitError(result.error);
                    setSubmitting(false);
                  }
                }}
              >
                <Icon icon={submitting ? Loader2 : Send} className={submitting ? "animate-spin" : undefined} />
                {submitting ? "Wird eingereicht …" : "Verbindlich einreichen"}
              </button>
            </div>
          </div>
        );
      }
    }
  })();

  return (
    <div className="space-y-5">
      {showWelcomeLinkBanner && (
        <Callout
          tone="info"
          icon={Link2}
          title="Entwurf angelegt – sichere dir deinen persönlichen Link"
          actions={
            <>
              <button type="button" className="btn-secondary" onClick={() => void copyLink()}>
                <Icon icon={copied ? Check : Copy} size={14} />
                {copied ? "Link kopiert" : "Link kopieren"}
              </button>
              <a className="btn-secondary" href={`/antrag/entwurf/${token}/entwurfslink`} target="_blank" rel="noopener">
                <Icon icon={Download} size={14} />
                Link als PDF
              </a>
              <button type="button" className="btn-ghost" onClick={dismissLinkHint}>
                <Icon icon={X} size={14} />
                Ausblenden
              </button>
            </>
          }
        >
          Mit deinem Entwurfslink kannst du den Antrag jederzeit fortsetzen (gespeichert bis {expiresFormatted}). Gib den Link nicht weiter – er bleibt auch links im Menü jederzeit abrufbar.
        </Callout>
      )}

      {props.mode === "amendment" && (
        <Callout tone="info" title={`Neue Fassung zu Antrag ${props.sourceNumber ?? ""}`}>
          Die bisherige Fassung bleibt beim Gremium als „veraltet“ sichtbar.
        </Callout>
      )}

      <div className="grid gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-label="Schritte des Antrags" className="space-y-4 lg:sticky lg:top-6 lg:self-start">
          {/* Mobile Step-Navigator */}
          <details ref={mobileNavRef} className="card group lg:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <p className="text-xs font-medium text-muted">Schritt {stepIndex + 1} von {steps.length}</p>
                <p className="truncate text-sm font-semibold text-primary">{stepLabel(step)}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-xs font-medium tabular-nums text-muted">{progressPercent} %</span>
                <Icon icon={ChevronDown} size={16} className="text-muted transition-transform group-open:rotate-180" />
              </div>
            </summary>
            <div className="space-y-4 border-t border-subtle px-4 pb-4 pt-3">
              <StepList steps={steps} current={step} statuses={statuses} onSelect={(key) => go(key, { revealCurrent: false })} />
              <div className="flex flex-wrap items-center gap-2 border-t border-subtle pt-3">
                <button type="button" className="btn-secondary flex-1 justify-center text-xs" onClick={() => void copyLink()}>
                  <Icon icon={copied ? Check : Copy} size={14} />
                  {copied ? "Kopiert" : "Entwurfslink"}
                </button>
                <a className="btn-secondary flex-1 justify-center text-xs" href={`/antrag/entwurf/${token}/entwurfslink`} target="_blank" rel="noopener">
                  <Icon icon={Download} size={14} />
                  Link-PDF
                </a>
              </div>
            </div>
          </details>

          {/* Desktop Step-Navigator */}
          <div className="card hidden p-4 lg:block">
            <div className="mb-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold uppercase tracking-wide text-muted">Fortschritt</span>
                <span className="font-medium tabular-nums text-secondary">{completedCount} / {steps.length}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sunken">
                <div
                  className="h-full rounded-full bg-brand-600 transition-[width] duration-300 ease-out"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
            <StepList steps={steps} current={step} statuses={statuses} onSelect={(key) => go(key, { revealCurrent: false })} />
            <div className="mt-4 flex min-h-5 items-center border-t border-subtle pt-3">
              <SaveState
                status={saveStatus}
                savedLabel="Entwurf gespeichert"
                dirtyLabel="Änderungen offen"
                savingLabel="Speichert …"
                error="Speichern fehlgeschlagen"
                onRetry={() => void save()}
              />
            </div>
          </div>

          {/* Kompakte Entwurfslink-Karte (Desktop) */}
          <div className="card hidden space-y-3 p-4 lg:block">
            <div className="flex items-center gap-2">
              <Icon icon={ShieldCheck} size={16} className="shrink-0 text-brand-600" />
              <h2 className="text-xs font-semibold uppercase tracking-wide text-secondary">Entwurf sichern</h2>
            </div>
            <p className="text-xs leading-relaxed text-muted">
              Jederzeit fortsetzen über deinen persönlichen Link (gültig bis {expiresFormatted}).
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-secondary justify-center px-2.5 text-xs" onClick={() => void copyLink()}>
                <Icon icon={copied ? Check : Copy} size={14} />
                {copied ? "Kopiert" : "Link"}
              </button>
              <a className="btn-secondary justify-center px-2.5 text-xs" href={`/antrag/entwurf/${token}/entwurfslink`} target="_blank" rel="noopener">
                <Icon icon={Download} size={14} />
                PDF
              </a>
            </div>
          </div>
        </aside>

        <section ref={cardRef} className="card min-w-0 p-5 sm:p-7">
          <div className="mb-6 border-b border-subtle pb-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-brand-700">
                Schritt {stepIndex + 1} von {steps.length}
              </span>
              <div className="flex min-h-5 items-center lg:hidden">
                <SaveState
                  status={saveStatus}
                  savedLabel="Gespeichert"
                  dirtyLabel="Änderungen offen"
                  savingLabel="Speichert …"
                  error="Fehler"
                  onRetry={() => void save()}
                />
              </div>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-primary">{stepLabel(step)}</h2>
            <p className="mt-1 text-sm text-secondary">{stepSubtitle[step]}</p>
          </div>

          {saveState === "error" && saveError && (
            <div className="mb-5">
              <Callout
                tone="danger"
                role="alert"
                title="Automatisches Speichern fehlgeschlagen"
                actions={
                  <button type="button" className="btn-secondary" onClick={() => void save()}>
                    Erneut speichern
                  </button>
                }
              >
                {saveError}
              </Callout>
            </div>
          )}

          {content}
        </section>
      </div>
    </div>
  );
}
