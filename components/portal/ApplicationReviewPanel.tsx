// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

// Antragsinformationen eines Portal-Antrags in der Kartenansicht: eingereichte
// Daten, Positionen mit genehmigten Beträgen und Haushaltstitel je Position,
// Antragsbescheid (docs/ANTRAGSPORTAL_PLAN.md). Die Fassungen stehen in der
// Seitenspalte (ApplicationVersions).
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeftRight, ArrowRight, CheckCircle2, ChevronRight, CircleAlert, FileCheck2, FileX2, History, PencilLine, ReceiptText, Undo2 } from "lucide-react";
import { Callout } from "@/components/ui/Callout";
import { Icon } from "@/components/ui/Icon";
import { Badge } from "@/components/ui/Badge";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Select } from "@/components/Select";
import { BudgetTitleSelect } from "@/components/BudgetTitleSelect";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { ItemPlanCorrection, type Change, type FlatRow, type ItemDraft } from "@/components/portal/ItemPlanCorrection";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";
import { groupIban, safeHttpUrl } from "@/lib/application-portal/model";
import { RECEIPT_TITLE_NOTICE, plannedItemAmount } from "@/lib/application-portal/item-plan";
import type { AccountOption } from "@/lib/accounts";
import type { AccountBudgetCatalogs } from "@/lib/budget-title-catalog";
import { fillApprovedAmountsAction, generateDecisionAction, markAmendmentSeenAction, setApprovedAmountAction } from "@/app/intern/card/[id]/portal-actions";
import { saveBudgetPlanAction } from "@/app/intern/card/[id]/budget-plan-actions";
import { useBudgetPlanWarnings } from "@/components/antrag/BudgetPlanWarningDialog";
import { moveCardAction } from "@/app/intern/board/actions";

type Item = { id: number; annex: "A" | "B"; label: string; productName: string | null; productUrl: string | null; offers: { url: string; priceCents: number }[]; offerReason: string | null; requestedCents: number; approvedCents: number | null };
type Totals = { a: { requested: number; approved: number }; b: { requested: number; approved: number }; total: { requested: number; approved: number }; undecided: number };
type PlanRow = { amount: number; budgetTitle: string; accountId?: number | null; itemId?: number; davonId?: number };
export type ItemPlanProps = {
  revision: number;
  allocations: PlanRow[];
  accounts: AccountOption[];
  /** Nur bei Schreibzugriff: Titelkataloge je Konto. */
  catalogs: AccountBudgetCatalogs;
  /** Eingeplante Titel je Position („Nummer — Bezeichnung“), auch für Lesende. */
  titleLabels: Record<number, string>;
  /** Anzeigenamen gespeicherter davon-Positionen (`davon …`). */
  davonLabels?: Record<number, string>;
  defaultAccountId: number | null;
  planYear: number;
  canPlan: boolean;
};
export type ReviewPanelProps = {
  cardId: number;
  canEdit: boolean;
  hasCert: boolean;
  locked: boolean;
  /** Anlage A (Produktlinks, Vergleichsangebote) ist am Board sichtbar. */
  annexAVisible: boolean;
  payload: { locationName: string; applicant: { name: string; email: string }; event: { title: string; date: string; place: string; participants: number | null; description: string }; payee: { holder: string; iban: string; bank: string; reason: string } | null };
  items: Item[];
  totals: Totals;
  version: { number: number; submittedAt: string; pdfState: string };
  decision: { id: number; filename: string; mime: string; signed: boolean; stale: boolean } | null;
  /** Bereich „Finanzantrag“ am Board ausgeblendet: Bescheid (und Antrags-PDFs) werden nicht übertragen. */
  decisionHidden?: boolean;
  currentDecision: "approved" | "rejected" | null;
  withdrawn: { at: string; reason: string | null; source: string | null; inColumn: boolean; statusId: number | null } | null;
  amendment: { at: string } | null;
  replacedBy: { id: number; number: string | null; title: string }[];
  replaces: { id: number; number: string | null; title: string }[];
  plan: ItemPlanProps;
};
export type VersionsProps = {
  versions: { id: number; number: number; submittedAt: string; supersededAt: string | null; pdfState: string; pdf: { id: number; filename: string } | null; seal: { subject: string; fingerprint: string; compromisedAt: string | null } | null }[];
};

const date = (value: string) => new Date(value).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" });
// Aufklappbare Unterbereiche: eigener Chevron statt des nativen Dreiecks (natives <details> bleibt).
const summaryClass = "flex cursor-pointer list-none items-center gap-2 rounded-md text-sm font-semibold text-primary focus-visible:shadow-focus focus-visible:outline-none [&::-webkit-details-marker]:hidden";
const day = (value: string) => value ? value.split("-").reverse().join(".") : "—";
const chevron = <Icon icon={ChevronRight} className="shrink-0 text-muted transition-transform duration-fast group-open:rotate-90" />;

/** Vom Antragsteller angegebener Link: nur http(s) wird klickbar, alles andere bleibt Text. */
function ApplicantLink({ url }: { url: string }) {
  const href = safeHttpUrl(url);
  return href ? <a className="text-link underline" href={href} target="_blank" rel="noopener noreferrer">{url}</a> : <span>{url}</span>;
}

/** E-Mail sauber umbrechen: bevorzugt vor „@“ und nach „.“ statt mitten im Wort. */
function EmailDisplay({ email }: { email: string }) {
  const at = email.indexOf("@");
  const content = at > 0 ? (
    <>
      {email.slice(0, at)}
      <wbr />
      @
      {email.slice(at + 1).split(".").map((part, index) => (
        <span key={index}>
          {index > 0 ? <>.</> : null}
          {index > 0 ? <wbr /> : null}
          {part}
        </span>
      ))}
    </>
  ) : email;
  return (
    <a
      href={`mailto:${email}`}
      className="mt-0.5 block max-w-full break-words [overflow-wrap:anywhere] text-secondary hover:text-link hover:underline"
    >
      {content}
    </a>
  );
}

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
  return <div className="w-full">
    <input aria-label={`Genehmigter Betrag ${item.label}`} inputMode="decimal" disabled={disabled} className="input h-9 text-right tabular-nums" placeholder="offen" value={text} onChange={(event) => { setText(event.target.value); setState("idle"); }} onBlur={() => void commit()} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void commit(); } }} />
    {state === "saving" && <span className="mt-0.5 block text-right text-xs text-muted">Speichert …</span>}{state === "error" && <span role="alert" className="mt-0.5 block text-right text-xs text-red-700">{message}</span>}
  </div>;
}

const draftsFrom = (rows: PlanRow[], items: Item[], defaultAccountId: number | null): Record<number, ItemDraft> =>
  Object.fromEntries(items.map((item) => { const row = rows.find((entry) => entry.itemId === item.id); return [item.id, row ? { accountId: row.accountId ?? null, budgetTitle: row.budgetTitle, davonId: row.davonId ?? null } : { accountId: defaultAccountId, budgetTitle: "", davonId: null }]; }));
const flatFrom = (rows: PlanRow[]): FlatRow[] => rows.filter((row) => row.itemId == null).map((row) => ({ amount: row.amount, budgetTitle: row.budgetTitle, accountId: row.accountId ?? null, davonId: row.davonId ?? null }));

export function ApplicationReviewPanel(props: ReviewPanelProps) {
  const router = useRouter();
  const plan = props.plan;
  const [items, setItems] = useState(props.items);
  const [totals, setTotals] = useState(props.totals);
  const [error, setError] = useState<string | null>(null);
  const [confirmFill, setConfirmFill] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<"approved" | "rejected" | null>(null);
  const [pending, startTransition] = useTransition();
  useEffect(() => { setItems(props.items); setTotals(props.totals); }, [props.items, props.totals]);

  // Einplanung je Position: Entwurf (Konto + Titel je Position, pauschale Altzeilen behalten/entfernen).
  const [drafts, setDrafts] = useState(() => draftsFrom(plan.allocations, props.items, plan.defaultAccountId));
  const [keptFlat, setKeptFlat] = useState(() => flatFrom(plan.allocations).map(() => true));
  const [savedRevision, setSavedRevision] = useState(plan.revision);
  const [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false);
  const [planMessage, setPlanMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [accountChange, setAccountChange] = useState<{ itemId: number; accountId: number | null } | null>(null);
  const [removeFlat, setRemoveFlat] = useState<number | null>(null);
  const [startCorrection, setStartCorrection] = useState(false), [correcting, setCorrecting] = useState(false), [review, setReview] = useState(false);
  const [reason, setReason] = useState(""), [confirmation, setConfirmation] = useState(""), [changes, setChanges] = useState<Change[]>([]);
  const inFlight = useRef(false);
  const warningGuard = useBudgetPlanWarnings(props.cardId);
  const flat = flatFrom(plan.allocations);
  useEffect(() => {
    if (dirty || saving || plan.revision < savedRevision) return;
    setDrafts(draftsFrom(plan.allocations, props.items, plan.defaultAccountId));
    setKeptFlat(flatFrom(plan.allocations).map(() => true));
    setSavedRevision(plan.revision);
  }, [plan.allocations, plan.revision, plan.defaultAccountId, props.items, dirty, saving, savedRevision]);
  useEffect(() => { const handler = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", handler); return () => window.removeEventListener("beforeunload", handler); }, [dirty]);

  const editable = props.canEdit && !props.locked && !props.withdrawn;
  const planEditable = plan.canPlan && !props.locked;
  const a = items.filter((item) => item.annex === "A"), b = items.filter((item) => item.annex === "B");
  const run = (action: () => Promise<{ error?: string } | object>) => startTransition(async () => { setError(null); const result = await action(); if ("error" in result && result.error) setError(result.error as string); router.refresh(); });
  const fill = () => { const filled = items.some((item) => item.approvedCents != null && item.approvedCents !== item.requestedCents); if (filled) setConfirmFill(true); else run(() => fillApprovedAmountsAction(props.cardId, false)); };
  const decide = (decision: "approved" | "rejected") => { if (props.decision) setConfirmDecision(decision); else run(() => generateDecisionAction(props.cardId, decision, false)); };

  const accountName = (id: number | null | undefined) => plan.accounts.find((account) => account.id === id)?.name ?? "Nicht angegeben";
  const savedRow = (itemId: number) => plan.allocations.find((row) => row.itemId === itemId);
  const davonText = (accountId: number | null | undefined, code: string, davonId: number | null | undefined) => {
    if (davonId == null) return "";
    const label = plan.catalogs[String(accountId)]?.find((o) => o.value === code)?.davon?.find((d) => d.id === davonId)?.label ?? plan.davonLabels?.[davonId];
    return label ? ` (${label})` : "";
  };
  const titleLabel = (itemId: number, code: string, davonId?: number | null) => {
    if (plan.titleLabels[itemId]) return plan.titleLabels[itemId];
    const base = plan.catalogs[String(drafts[itemId]?.accountId)]?.find((option) => option.value === code)?.label ?? code;
    return `${base}${davonText(drafts[itemId]?.accountId, code, davonId)}`;
  };
  const setDraft = (itemId: number, next: ItemDraft) => { setDrafts((all) => ({ ...all, [itemId]: next })); setDirty(true); setPlanMessage(null); };
  const chooseAccount = (itemId: number, accountId: number | null) => {
    const draft = drafts[itemId];
    if (accountId === draft?.accountId) return;
    if (draft?.budgetTitle) setAccountChange({ itemId, accountId }); else setDraft(itemId, { accountId, budgetTitle: "", davonId: null });
  };
  const discard = () => { setDrafts(draftsFrom(plan.allocations, props.items, plan.defaultAccountId)); setKeptFlat(flat.map(() => true)); setDirty(false); setPlanMessage(null); };
  const payload = () => [
    ...items.flatMap((item) => { const draft = drafts[item.id]; return draft?.budgetTitle ? [{ itemId: item.id, amount: centsToInput(plannedItemAmount(item)), budgetTitle: draft.budgetTitle, accountId: draft.accountId, ...(draft.davonId != null ? { davonId: draft.davonId } : {}) }] : []; }),
    ...flat.flatMap((row, index) => keptFlat[index] ? [{ amount: centsToInput(row.amount), budgetTitle: row.budgetTitle, accountId: row.accountId, ...(row.davonId != null ? { davonId: row.davonId } : {}) }] : []),
  ];
  async function save(correction?: { reason: string; confirmation: string }) {
    if (inFlight.current) return;
    const missing = items.filter((item) => drafts[item.id]?.budgetTitle && !drafts[item.id]?.accountId);
    if (missing.length) { setPlanMessage({ text: "Bitte für jede eingeplante Position ein Konto auswählen.", error: true }); return; }
    inFlight.current = true; setSaving(true); setPlanMessage(null);
    try {
      const result = await saveBudgetPlanAction(props.cardId, savedRevision, payload(), { confirmAccountChange: true, explicitItems: true, ...(correction ? { correction } : {}) });
      if (result.error) { setPlanMessage({ text: result.error, error: true }); return; }
      if (result.revision != null) { setSavedRevision(result.revision); setDirty(false); setCorrecting(false); setReview(false); setReason(""); setConfirmation(""); setPlanMessage({ text: correction ? "Korrektureintrag gespeichert." : "Einplanung gespeichert.", error: false }); router.refresh(); }
    } catch { setPlanMessage({ text: "Speichern fehlgeschlagen. Dein Entwurf bleibt erhalten.", error: true }); }
    finally { inFlight.current = false; setSaving(false); }
  }
  function previewCorrection() {
    if (!reason.trim()) { setPlanMessage({ text: "Bitte die Korrektur begründen.", error: true }); return; }
    const list: Change[] = [];
    items.forEach((item, index) => {
      const before = savedRow(item.id), draft = drafts[item.id];
      const beforeText = before ? `${accountName(before.accountId)} · HT ${before.budgetTitle}${davonText(before.accountId, before.budgetTitle, before.davonId)}` : "Nicht eingeplant";
      const afterText = draft?.budgetTitle ? `${accountName(draft.accountId)} · HT ${draft.budgetTitle}${davonText(draft.accountId, draft.budgetTitle, draft.davonId)}` : "Nicht eingeplant";
      if (beforeText !== afterText) list.push({ label: `Position ${index + 1}: ${item.label}`, before: beforeText, after: afterText });
    });
    flat.forEach((row, index) => { if (!keptFlat[index]) list.push({ label: `Pauschale Zeile ${index + 1}`, before: `${formatCents(row.amount)} · ${accountName(row.accountId)} · HT ${row.budgetTitle}${davonText(row.accountId, row.budgetTitle, row.davonId)}`, after: "Entfernt" }); });
    if (!list.length) { setPlanMessage({ text: "Bitte mindestens ein Konto oder einen Haushaltstitel ändern.", error: true }); return; }
    if (items.some((item) => drafts[item.id]?.budgetTitle && !drafts[item.id]?.accountId)) { setPlanMessage({ text: "Bitte für jede eingeplante Position ein Konto auswählen.", error: true }); return; }
    setChanges(list); setConfirmation(""); setPlanMessage(null); setReview(true);
  }
  const closeCorrection = () => { if (saving) return; setCorrecting(false); setReview(false); discard(); setReason(""); setConfirmation(""); };

  const plannedTotal = items.reduce((sum, item) => sum + (drafts[item.id]?.budgetTitle ? plannedItemAmount(item) : 0), 0) + flat.reduce((sum, row, index) => sum + (keptFlat[index] ? row.amount : 0), 0);
  const unplanned = items.filter((item) => !drafts[item.id]?.budgetTitle).length;
  const titleCount = new Set(items.flatMap((item) => drafts[item.id]?.budgetTitle ? [drafts[item.id].budgetTitle] : [])).size;
  const accountOptions = [{ value: "", label: "Konto wählen" }, ...plan.accounts.map((account) => ({ value: String(account.id), label: account.name }))];
  const notice = (text: React.ReactNode, action?: React.ReactNode) => <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4"><div className="min-w-0">{text}</div>{action && <div className="shrink-0">{action}</div>}</div>;
  const amountGrid = "grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 sm:grid-cols-[1.75rem_minmax(0,1fr)_7.5rem_8.5rem]";

  const planning = (item: Item, index: number) => {
    const draft = drafts[item.id] ?? { accountId: null, budgetTitle: "", davonId: null };
    const saved = savedRow(item.id);
    if (planEditable) return <div className="grid min-w-0 gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
      <Select portal searchable ariaLabel={`Konto Position ${index + 1}`} value={draft.accountId ? String(draft.accountId) : ""} options={accountOptions} disabled={saving} onChange={(value) => chooseAccount(item.id, value ? Number(value) : null)} />
      <BudgetTitleSelect ariaLabel={`Haushaltstitel Position ${index + 1}`} value={draft.budgetTitle} disabled={saving} preservedValue={saved?.accountId === draft.accountId ? saved?.budgetTitle : undefined} davonId={draft.davonId} preservedDavonId={saved?.accountId === draft.accountId && saved?.budgetTitle === draft.budgetTitle ? saved?.davonId ?? null : null} preservedDavonLabel={saved?.davonId != null ? plan.davonLabels?.[saved.davonId] : undefined} options={plan.catalogs[String(draft.accountId)] ?? []} onChange={(value) => { if (value !== draft.budgetTitle) setDraft(item.id, { ...draft, budgetTitle: value, davonId: null }); }} onDavonChange={(davonId) => { if (davonId !== draft.davonId) setDraft(item.id, { ...draft, davonId }); }} />
    </div>;
    return saved ? <p className="min-w-0 text-sm text-secondary"><span className="text-muted">{accountName(saved.accountId)} · </span><span className="font-medium text-primary">{titleLabel(item.id, saved.budgetTitle, saved.davonId)}</span></p>
      : <p className="text-sm text-muted">Noch kein Haushaltstitel eingeplant.</p>;
  };

  return <section className="card divide-y divide-subtle" aria-label="Antragsinformationen" data-live-refresh-managed data-live-refresh-dirty={dirty} data-live-refresh-block={dirty || saving || correcting}>
    <header className="space-y-3 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold text-primary">Antragsinformationen</h2>
        <span className="text-small text-muted">Fassung {props.version.number} · eingereicht {date(props.version.submittedAt)}</span>
      </div>
      {(props.replaces.length > 0 || props.replacedBy.length > 0) && <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted">
        {props.replaces.map((entry) => <span key={`replaces-${entry.id}`} className="inline-flex items-center gap-1.5"><Icon icon={ArrowLeftRight} size={14} className="shrink-0" /><span>Ersetzt <Link className="text-link hover:underline" href={`/intern/card/${entry.id}`}>Antrag {entry.number ?? `#${entry.id}`}</Link> (dort zurückgezogen).</span></span>)}
        {props.replacedBy.map((entry) => <span key={`replaced-${entry.id}`} className="inline-flex items-center gap-1.5"><Icon icon={ArrowRight} size={14} className="shrink-0" /><span>Ersetzt durch <Link className="text-link hover:underline" href={`/intern/card/${entry.id}`}>Antrag {entry.number ?? `#${entry.id}`}</Link>.</span></span>)}
      </p>}
      {props.withdrawn && !props.withdrawn.inColumn && <Callout tone="danger" icon={Undo2} role="alert">{notice(<>
        <p className="font-semibold">Antrag zurückgezogen am {date(props.withdrawn.at)}</p>
        <p className="mt-0.5">{props.withdrawn.reason ? `Begründung: ${props.withdrawn.reason}` : "Ohne Begründung."}</p>
      </>, props.canEdit && props.withdrawn.statusId != null && <button type="button" className="btn-danger btn-wrap" disabled={pending} onClick={() => run(async () => { await moveCardAction(props.cardId, props.withdrawn!.statusId!, []); return {}; })}>In Spalte „Zurückgezogen“ verschieben</button>)}</Callout>}
      {props.withdrawn?.inColumn && <Callout tone="neutral" icon={Undo2}>Vom Antragsteller zurückgezogen am {date(props.withdrawn.at)}{props.withdrawn.reason ? ` – ${props.withdrawn.reason}` : ""}.</Callout>}
      {props.amendment && <Callout tone="info" icon={History}>{notice(<>
        <p className="font-semibold">Neue Fassung {props.version.number} eingegangen am {date(props.amendment.at)}.</p>
        <p className="mt-0.5">Die Daten unten zeigen den neuen Stand. Haushaltstitel unveränderter Positionen wurden übernommen.</p>
      </>, props.canEdit && <button type="button" className="btn-secondary btn-wrap" disabled={pending} onClick={() => run(() => markAmendmentSeenAction(props.cardId))}>Als gesehen markieren</button>)}</Callout>}
      <dl className="grid gap-x-6 gap-y-3 pt-1 text-sm sm:grid-cols-2">
        <div className="min-w-0"><dt className="text-xs font-medium text-muted">Antragsteller/in</dt><dd className="mt-0.5 break-words text-primary">{props.payload.applicant.name || "—"}{props.payload.applicant.email && <EmailDisplay email={props.payload.applicant.email} />}</dd></div>
        <div className="min-w-0"><dt className="text-xs font-medium text-muted">Veranstaltung</dt><dd className="mt-0.5 break-words text-primary">{props.payload.event.title}</dd></div>
        <div className="min-w-0"><dt className="text-xs font-medium text-muted">Datum und Ort</dt><dd className="mt-0.5 break-words text-primary">{day(props.payload.event.date)}<span className="block text-muted">{props.payload.event.place}</span></dd></div>
        <div className="min-w-0"><dt className="text-xs font-medium text-muted">Standort · Teilnehmende</dt><dd className="mt-0.5 break-words text-primary">{props.payload.locationName || "—"}<span className="block text-muted">{props.payload.event.participants ?? "—"} erwartet</span></dd></div>
      </dl>
      <details className="group"><summary className={summaryClass}>{chevron}Beschreibung der Veranstaltung</summary>
        <p className="mt-2 whitespace-pre-wrap break-words pl-6 text-sm text-secondary">{props.payload.event.description}</p>
      </details>
    </header>

    <div className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-primary">Positionen und Haushaltstitel</h3>
          <p className="mt-0.5 text-xs text-muted">Haushaltsjahr {plan.planYear} · eingeplant wird je Position der genehmigte, sonst der beantragte Betrag.</p>
        </div>
        {editable && <button type="button" className="btn-secondary btn-wrap" disabled={pending} onClick={fill}>Alle beantragten Beträge übernehmen</button>}
      </div>
      <div className="rounded-xl border border-subtle">
        <div className={`${amountGrid} hidden border-b border-subtle bg-sunken px-4 py-2 text-xs font-medium text-muted sm:grid`}><span>Nr.</span><span>Antragsgegenstand · Konto und Haushaltstitel</span><span className="text-right">Beantragt</span><span className="text-right">Genehmigt</span></div>
        <ol className="divide-y divide-subtle">{items.map((item, index) => <li key={item.id} className={`${amountGrid} items-start gap-y-2 px-4 py-3`}>
          <span className="pt-1.5 text-sm tabular-nums text-muted">{index + 1}</span>
          <div className="min-w-0 pt-1.5">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-primary"><span className="min-w-0 break-words">{item.label}</span><Badge tone={item.annex === "A" ? "neutral" : "brand"}>{item.annex === "A" ? "Rechnung" : "Quittung"}</Badge></p>
            {item.productName && <p className="break-words text-xs text-muted">{item.productName}</p>}
          </div>
          <div className="col-start-2 flex items-start justify-between gap-3 sm:contents">
            <span className="whitespace-nowrap pt-1.5 text-sm tabular-nums text-secondary sm:text-right"><span className="text-xs text-muted sm:hidden">Beantragt </span>{formatCents(item.requestedCents)}</span>
            <div className="w-32 shrink-0 sm:w-auto">{editable ? <ApprovedInput cardId={props.cardId} item={item} disabled={pending} onSaved={(next, cents) => { setTotals(next); setItems((list) => list.map((entry) => entry.id === item.id ? { ...entry, approvedCents: cents } : entry)); }} /> : <p className="pt-1.5 text-right text-sm font-medium tabular-nums text-primary"><span className="text-xs font-normal text-muted sm:hidden">Genehmigt </span>{item.approvedCents == null ? "offen" : formatCents(item.approvedCents)}</p>}</div>
          </div>
          <div className="col-start-2 min-w-0 sm:col-span-3">{planning(item, index)}</div>
        </li>)}</ol>
        <dl className="space-y-1 border-t border-subtle bg-sunken px-4 py-3 text-sm">
          {a.length > 0 && b.length > 0 && <>
            <div className={`${amountGrid} text-secondary`}><dt className="col-span-2 sm:col-span-2">Summe Anlage A (Rechnung)</dt><dd className="col-start-2 tabular-nums sm:col-start-auto sm:text-right">{formatCents(totals.a.requested)}<span className="text-muted sm:hidden"> → {formatCents(totals.a.approved)}</span></dd><dd className="hidden text-right tabular-nums sm:block">{formatCents(totals.a.approved)}</dd></div>
            <div className={`${amountGrid} text-secondary`}><dt className="col-span-2 sm:col-span-2">Summe Anlage B (Quittung)</dt><dd className="col-start-2 tabular-nums sm:col-start-auto sm:text-right">{formatCents(totals.b.requested)}<span className="text-muted sm:hidden"> → {formatCents(totals.b.approved)}</span></dd><dd className="hidden text-right tabular-nums sm:block">{formatCents(totals.b.approved)}</dd></div>
          </>}
          <div className={`${amountGrid} font-semibold text-primary`}><dt className="col-span-2 sm:col-span-2">Gesamt</dt><dd className="col-start-2 tabular-nums sm:col-start-auto sm:text-right">{formatCents(totals.total.requested)}<span className="sm:hidden"> → {formatCents(totals.total.approved)}</span></dd><dd className={`hidden text-right tabular-nums sm:block ${totals.total.approved !== totals.total.requested ? "text-warning-800" : ""}`}>{formatCents(totals.total.approved)}</dd></div>
          <div className={`${amountGrid} pt-1 text-secondary`}><dt className="col-span-2 sm:col-span-2">Eingeplant{titleCount > 1 ? ` (${titleCount} Haushaltstitel)` : ""}</dt><dd className={`col-start-2 tabular-nums sm:col-span-2 sm:col-start-auto sm:text-right ${plannedTotal !== totals.total.approved ? "font-semibold text-red-700" : ""}`}>{formatCents(plannedTotal)}{plannedTotal !== totals.total.approved ? " – weicht vom genehmigten Betrag ab" : ""}</dd></div>
        </dl>
      </div>
      <p className="text-xs text-muted">Genehmigte Beträge: leer = noch nicht entschieden, 0 € = nicht genehmigt; sie werden beim Verlassen des Feldes gespeichert.{totals.undecided > 0 ? ` Noch offen: ${totals.undecided} Position(en).` : ""}{unplanned > 0 ? ` Ohne Haushaltstitel: ${unplanned} Position(en).` : ""}</p>

      {flat.length > 0 && <div className="space-y-2 rounded-xl border border-dashed border-subtle p-4">
        <h4 className="text-sm font-semibold text-primary">Bisherige Einplanung ohne Positionsbezug</h4>
        <p className="text-xs text-muted">Diese Zeilen stammen aus der früheren pauschalen Einplanung. Sie zählen weiter mit, bis sie entfernt werden; plane die Titel stattdessen je Position ein.</p>
        <ul className="divide-y divide-subtle">{flat.map((row, index) => <li key={index} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
          <span className={keptFlat[index] ? "text-secondary" : "text-muted line-through"}>{formatCents(row.amount)} · {accountName(row.accountId)} · HT {row.budgetTitle}</span>
          {planEditable && (keptFlat[index] ? <button type="button" className="btn-secondary btn-sm" disabled={saving} onClick={() => setRemoveFlat(index)}>Entfernen</button> : <button type="button" className="btn-secondary btn-sm" disabled={saving} onClick={() => { setKeptFlat((list) => list.map((kept, i) => i === index ? true : kept)); setDirty(true); }}>Behalten</button>)}
        </li>)}</ul>
      </div>}

      {b.length > 0 && <Callout tone="warning" icon={ReceiptText} title="Hinweis für Antragstellende">{RECEIPT_TITLE_NOTICE} Die eingeplanten Titel (ohne Konto) sehen Antragstellende auf ihrer Statusseite.</Callout>}

      {planEditable && dirty && <div className="sticky bottom-3 z-10 flex flex-col gap-3 rounded-xl border border-brand-200 bg-surface p-3 shadow-md sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-secondary">Ungespeicherte Änderungen an der Einplanung.</p>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-secondary" disabled={saving} onClick={discard}>Verwerfen</button><button type="button" className="btn-primary" disabled={saving || warningGuard.checking} onClick={() => { if (items.some((item) => drafts[item.id]?.budgetTitle && !drafts[item.id]?.accountId)) { void save(); return; } void warningGuard.guard(payload(), true, () => void save()); }}>{warningGuard.checking ? "Wird geprüft …" : saving ? "Wird gespeichert …" : "Einplanung speichern"}</button></div>
      </div>}
      {plan.canPlan && props.locked && <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Die Karte ist gesperrt. Konten und Titel lassen sich nur über einen begründeten Korrektureintrag ändern.</p>
        <button type="button" className="btn-secondary" onClick={() => setStartCorrection(true)}><Icon icon={PencilLine} />Korrektureintrag anlegen</button>
      </div>}
      {planMessage && !correcting && <p role={planMessage.error ? "alert" : "status"} className={`text-sm ${planMessage.error ? "text-red-700" : "text-secondary"}`}>{planMessage.text}</p>}

      {((a.length > 0 && props.annexAVisible) || (b.length > 0 && props.payload.payee)) && <div className="grid gap-3 xl:grid-cols-2">
        {a.length > 0 && props.annexAVisible && <details className="group rounded-xl border border-subtle p-4"><summary className={summaryClass}>{chevron}Anlage A – Produktlinks und Angebote ({a.length})</summary>
          <ol className="mt-3 space-y-3">{a.map((item) => <li key={item.id} className="space-y-1 text-sm"><p className="font-medium text-primary">{items.indexOf(item) + 1}. {item.label}{item.productName ? ` – ${item.productName}` : ""}</p>
            {item.productUrl && <p className="break-all"><span className="text-muted">Produkt: </span><ApplicantLink url={item.productUrl} /></p>}
            {item.offers.map((offer, offerIndex) => <p key={offerIndex} className="break-all"><span className="text-muted">Vergleichsangebot {offerIndex + 1} ({formatCents(offer.priceCents)}): </span><ApplicantLink url={offer.url} /></p>)}
            {item.offerReason && <p className="break-words"><span className="text-muted">Begründung: </span>{item.offerReason}</p>}</li>)}</ol></details>}
        {b.length > 0 && props.payload.payee && <details className="group rounded-xl border border-subtle p-4"><summary className={summaryClass}>{chevron}Anlage B – Zahlungsempfänger</summary>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-xs font-medium text-muted">Kontoinhaber</dt><dd className="break-words">{props.payload.payee.holder}</dd></div><div><dt className="text-xs font-medium text-muted">IBAN</dt><dd className="break-all font-mono">{groupIban(props.payload.payee.iban)}</dd></div><div><dt className="text-xs font-medium text-muted">Bank</dt><dd className="break-words">{props.payload.payee.bank}</dd></div><div className="sm:col-span-2"><dt className="text-xs font-medium text-muted">Begründung</dt><dd className="whitespace-pre-wrap break-words">{props.payload.payee.reason}</dd></div></dl></details>}
      </div>}
    </div>

    <div className="space-y-3 p-5">
      <h3 className="text-base font-semibold text-primary">Antragsbescheid</h3>
      {props.decision ? <div className="space-y-2 text-sm">
        <p className="flex flex-wrap items-center gap-2"><Icon icon={props.currentDecision === "approved" ? FileCheck2 : FileX2} className={props.currentDecision === "approved" ? "text-green-700" : "text-red-700"} />
          <AttachmentLink id={props.decision.id} filename={props.decision.filename} mime={props.decision.mime} src={`/api/attachment/${props.decision.id}`} editable={props.canEdit && !props.locked} signOnly hasCert={props.hasCert} className="text-link underline" />
          <span className={props.decision.signed ? "text-xs text-green-700" : "text-xs text-amber-700"}>{props.decision.signed ? "signiert" : "noch nicht signiert"}</span></p>
        {props.decision.stale && <p role="alert" className="flex gap-2 rounded-md bg-amber-50 p-2 text-amber-900"><Icon icon={CircleAlert} className="mt-0.5 shrink-0" />Der Bescheid ist veraltet (Beträge, Haushaltstitel, Hinweis oder Fassung haben sich geändert). Bitte neu erzeugen.</p>}
        <p className="text-xs text-muted">{props.locked ? "Der Bescheid ist für die Antragstellenden über den Status-Link sichtbar." : "Öffne den Bescheid zum Signieren und klicke direkt auf das Unterschriftsfeld (oder ziehe bei Bedarf über „Signieren“ einen eigenen Bereich auf). Antragstellende sehen ihn erst nach der Kartensperre. Die Antragsannahme nennt die eingeplanten Haushaltstitel je Position."}</p>
      </div> : <p className="text-sm text-muted">{props.decisionHidden ? "Der Bereich „Finanzantrag“ ist auf diesem Board ausgeblendet; ein vorhandener Bescheid wird hier nicht angezeigt." : "Noch kein Bescheid erzeugt. Die Antragsannahme nennt die eingeplanten Haushaltstitel je Position."}</p>}
      {editable && <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-primary bg-green-700 hover:bg-green-800" disabled={pending || dirty} title={dirty ? "Bitte zuerst die Einplanung speichern." : undefined} onClick={() => decide("approved")}><Icon icon={FileCheck2} />Antrag annehmen</button>
        <button type="button" className="btn-danger" disabled={pending} onClick={() => decide("rejected")}><Icon icon={FileX2} />Antrag ablehnen</button>
      </div>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    </div>

    <ConfirmDialog open={confirmFill} title="Beträge überschreiben?" message="Einige Positionen haben bereits einen anderen genehmigten Betrag. Sollen diese mit dem beantragten Betrag überschrieben werden? „Abbrechen“ füllt nur die leeren Felder." confirmLabel="Alle überschreiben" onClose={() => { setConfirmFill(false); run(() => fillApprovedAmountsAction(props.cardId, false)); }} onConfirm={() => { setConfirmFill(false); run(() => fillApprovedAmountsAction(props.cardId, true)); }} />
    <ConfirmDialog open={confirmDecision != null} title="Bestehenden Bescheid ersetzen?" message={`Der bisherige Bescheid wird endgültig gelöscht${props.decision?.signed ? " (einschließlich seiner Signatur)" : ""} und durch eine ${confirmDecision === "approved" ? "Antragsannahme" : "Antragsablehnung"} ersetzt.`} confirmLabel="Ersetzen" onClose={() => setConfirmDecision(null)} onConfirm={() => { const decision = confirmDecision!; setConfirmDecision(null); run(() => generateDecisionAction(props.cardId, decision, true)); }} />
    <ConfirmDialog open={accountChange != null} title="Konto ändern" message={`Konto dieser Position wirklich von „${accountName(accountChange ? drafts[accountChange.itemId]?.accountId : null)}“ zu „${accountName(accountChange?.accountId)}“ ändern? Der Haushaltstitel wird dabei zurückgesetzt.`} confirmLabel="Konto wechseln" onClose={() => setAccountChange(null)} onConfirm={() => { if (accountChange) setDraft(accountChange.itemId, { accountId: accountChange.accountId, budgetTitle: "", davonId: null }); setAccountChange(null); }} />
    <ConfirmDialog open={removeFlat != null} title="Pauschale Einplanung entfernen" message="Diese Zeile ohne Positionsbezug entfernen? Die Änderung wird erst beim Speichern übernommen." confirmLabel="Entfernen" onClose={() => setRemoveFlat(null)} onConfirm={() => { setKeptFlat((list) => list.map((kept, i) => i === removeFlat ? false : kept)); setDirty(true); setRemoveFlat(null); }} />
    <ConfirmDialog open={startCorrection} title="Korrektureintrag anlegen" message="Die Karte bleibt gesperrt. Du kannst ausschließlich Konten und Haushaltstitel der Positionen korrigieren. Die bisherigen Werte bleiben mit Begründung und Person nachvollziehbar erhalten." confirmLabel="Korrektur vorbereiten" onClose={() => setStartCorrection(false)} onConfirm={() => { setStartCorrection(false); discard(); setCorrecting(true); }} />
    {plan.canPlan && props.locked && <ItemPlanCorrection open={correcting} review={review} saving={saving}
      items={items.map((item, index) => { const row = savedRow(item.id); return { id: item.id, index, label: item.label, amount: plannedItemAmount(item), before: row ? { accountId: row.accountId ?? null, budgetTitle: row.budgetTitle, davonId: row.davonId ?? null } : null }; })}
      drafts={drafts} flat={flat} keptFlat={keptFlat} accounts={plan.accounts} catalogs={plan.catalogs} davonLabels={plan.davonLabels}
      reason={reason} confirmation={confirmation} changes={changes} message={planMessage?.error ? planMessage.text : ""} accountName={accountName}
      onDraft={setDraft} onAccount={(itemId, accountId) => setDraft(itemId, { accountId, budgetTitle: "", davonId: null })} onToggleFlat={(index) => { setKeptFlat((list) => list.map((kept, i) => i === index ? !kept : kept)); setDirty(true); }}
      onReason={(value) => { setReason(value); setDirty(true); }} onConfirmation={setConfirmation}
      onClose={closeCorrection} onPreview={previewCorrection} onBack={() => setReview(false)} onSave={() => void warningGuard.guard(payload(), true, () => void save({ reason, confirmation }))} />}
    {warningGuard.dialog}
  </section>;
}

/** Eingereichte Fassungen mit Siegelstatus (Seitenspalte der Kartenansicht). */
export function ApplicationVersions({ versions }: VersionsProps) {
  const current = versions.find((entry) => !entry.supersededAt);
  return <section className="card text-sm" aria-label="Eingereichte Fassungen">
    <h2 className="border-b border-subtle px-4 py-3 text-small font-semibold text-primary">Eingereichte Fassungen<span className="ml-2 text-xs font-normal tabular-nums text-muted">{versions.length}</span></h2>
    <ul className="divide-y divide-subtle">{versions.map((entry) => <li key={entry.id} className="space-y-1 px-4 py-3">
      <p className="flex flex-wrap items-center gap-2"><Badge tone={entry.supersededAt ? "neutral" : "success"}>{entry.supersededAt ? "veraltet" : "aktuell"}</Badge><span className="font-medium text-primary">Fassung {entry.number}</span></p>
      <p className="text-xs text-muted">vom {date(entry.submittedAt)}{entry.supersededAt ? ` · ersetzt am ${date(entry.supersededAt)}` : ""}</p>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {entry.pdf ? <AttachmentLink id={entry.pdf.id} filename={entry.pdf.filename} mime="application/pdf" src={`/api/attachment/${entry.pdf.id}`} className="min-w-0 break-all text-link underline" /> : <span className="text-muted">{entry.pdfState === "pending" ? "PDF wird erzeugt …" : "kein PDF"}</span>}
        {entry.seal ? entry.seal.compromisedAt ? <span className="text-xs font-medium text-red-700" title={`SHA-256 ${entry.seal.fingerprint}`}><Icon icon={CircleAlert} size={14} className="mr-1 inline" />Siegel kompromittiert seit {date(entry.seal.compromisedAt)}</span> : <span className="text-xs text-green-700" title={`SHA-256 ${entry.seal.fingerprint}`}><Icon icon={CheckCircle2} size={14} className="mr-1 inline" />Gesiegelt</span> : entry.pdf ? <span className="text-xs text-amber-700">ohne Siegel</span> : null}
      </p>
    </li>)}</ul>
    {current?.seal && <p className="break-all border-t border-subtle px-4 py-3 text-xs text-muted">Siegel: {current.seal.subject}, SHA-256 {current.seal.fingerprint}</p>}
    {current?.seal?.compromisedAt && <p role="alert" className="mx-4 mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">Das Siegelzertifikat der aktuellen Fassung wurde am {date(current.seal.compromisedAt)} als kompromittiert markiert. Die Datei stimmt weiter mit der in Orlina gespeicherten Prüfsumme überein, das Siegel im PDF allein ist aber kein Echtheitsnachweis mehr.</p>}
  </section>;
}
