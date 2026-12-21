// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { createContext, useActionState, useContext, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { clsx } from "clsx";
import { ArrowRight, CircleCheck, PenLine, TriangleAlert, type LucideIcon } from "lucide-react";
import { DatePicker } from "@/components/DatePicker";
import { Select } from "@/components/Select";
import { Modal } from "@/components/Modal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ConfirmFooter } from "@/components/ui/ConfirmParts";
import { Icon } from "@/components/ui/Icon";
import { PdfViewerModal } from "@/components/pdf/PdfViewerModal";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { useCashbookDraft } from "./DraftContext";
import type { BudgetTitleOption } from "@/lib/budget-title-catalog";
import { PaymentFields } from "./PaymentEditor";
import { entryFields, type CashbookEntryKind, type CashbookPayment, type CashbookRole } from "@/lib/cashbook-types";
import { formatCents } from "@/lib/money";
import { cashbookDateBounds, currentCashbookYear, defaultCashbookDate } from "@/lib/cashbook/calendar-year";
import { todayInBerlin } from "@/lib/dates";
import { markCashbookInstructionIncorrectAction, prepareCashbookSignatureAction, correctCashbookAction, signCashbookAction, transitionCashbookAction, uploadBusinessReceiptAction, type CashbookActionState } from "@/app/intern/kassenbuch/actions";

type Dialog = "submit" | "authorize" | "return" | "date" | "confirmDate" | "correction" | "flag" | "resolveFlag" | null;
type TransitionName = "submit" | "authorize" | "return" | "office" | "bookingDate" | "resolveFlag";

export type EntryControlsProps = {
    /** Einnahmen haben keine Anweisung; ihre Korrektur umfasst nur die Einnahmefelder. */
    kind?: CashbookEntryKind;
    budgetTitles?: BudgetTitleOption[];
    id: number;
    revision: number;
    state: string;
    data: CashbookPayment;
    canDraft: boolean;
    canSecond: boolean;
    canWrite: boolean;
    canFlag: boolean;
    canResolveFlag: boolean;
    isOffice: boolean;
    officeDone: boolean;
    firstSigned: boolean;
    secondSigned: boolean;
    hasForm: boolean;
    hasCert: boolean;
    writers: {
        id: number;
        name: string;
    }[];
    defaultSecond: number | null;
    bookingDate: string | null;
    bookingNumber?: string | null;
    bookingYear?: number;
    secondPreparation?: { place: string; date: string; userId: number };
    /** Display only: name of the person the entry is currently assigned to for the second signature. */
    secondSignerName?: string | null;
    isCorrection?: boolean;
    /** Rolle der zuerst unterschreibenden Person (bestimmt das aktive Signaturfeld). */
    creatorRole?: CashbookRole;
};

type EntryContext = EntryControlsProps & {
    bookingYear: number;
    dirty: boolean;
    pending: boolean;
    error: string;
    setDialog: (dialog: Dialog) => void;
    openFlag: () => void;
    action: (name: TransitionName) => Promise<void>;
    secondPlace: string;
    setSecondPlace: (value: string) => void;
    secondDate: string;
    setSecondDate: (value: string) => void;
    prepareSignature: () => Promise<void>;
    uploadAction: (payload: FormData) => void;
    uploadState: CashbookActionState;
    uploadPending: boolean;
};

const Context = createContext<EntryContext | null>(null);
function useEntry() {
    const value = useContext(Context);
    if (!value) throw new Error("EntryControls fehlt.");
    return value;
}
/** Read-only access for sibling components of the entry view (e.g. the document list). */
export function useEntryControls() { return useEntry(); }

/**
 * Holds the state, server-action calls and dialogs of one cashbook entry. The
 * visible parts (task box, danger zone, document upload) are rendered where the
 * page places them; every dialog is rendered once here.
 */
export function EntryControls({ children, ...props }: EntryControlsProps & { children: ReactNode }) {
    const { id, revision, data, officeDone, writers, defaultSecond, bookingNumber, secondPreparation, canDraft, canSecond, firstSigned, secondSigned, hasCert, budgetTitles = [], creatorRole } = props;
    const kind = props.kind ?? "expense", fields = entryFields(kind);
    const activeSignatureSlotId: CashbookRole | undefined = creatorRole
        ? (canDraft ? creatorRole : canSecond ? (creatorRole === "speaker" ? "finance" : "speaker") : undefined)
        : undefined;
    const bookingYear = props.bookingYear ?? currentCashbookYear();
    const { dirty } = useCashbookDraft();
    const router = useRouter();
    const [error, setError] = useState(""), [pending, setPending] = useState(false), [second, setSecond] = useState(defaultSecond ? String(defaultSecond) : ""), [comment, setComment] = useState(""), [date, setDate] = useState(defaultCashbookDate(bookingYear)), [dialog, setDialog] = useState<Dialog>(null), [correcting, setCorrecting] = useState(false), [corrected, setCorrected] = useState(data), [reason, setReason] = useState(""), [review, setReview] = useState(false), [confirmation, setConfirmation] = useState("");
    const [flagConfirmation, setFlagConfirmation] = useState("");
    const [flagReason, setFlagReason] = useState("");
    const [chooseSecond, setChooseSecond] = useState(false);
    const [secondPlace, setSecondPlace] = useState(secondPreparation?.place ?? "");
    const [secondDate, setSecondDate] = useState(secondPreparation?.date ?? todayInBerlin());
    const [signaturePreview, setSignaturePreview] = useState<{revision:number;fileId:string} | null>(null);
    const signatureDirty = (canDraft && !firstSigned || canSecond && !secondSigned) && (secondPlace !== (secondPreparation?.place ?? "") || secondDate !== (secondPreparation?.date ?? todayInBerlin()));
    async function prepareSignature() {
        if (pending) return;
        setPending(true); setError("");
        try {
            const result = await prepareCashbookSignatureAction(id, revision, { place: secondPlace, date: secondDate });
            if ("error" in result) setError(result.error); else setSignaturePreview(result);
        } catch { setError("Die Vorbereitung ist fehlgeschlagen. Bitte erneut versuchen."); } finally { setPending(false); }
    }
    const [uploadState, uploadAction, uploadPending] = useActionState(uploadBusinessReceiptAction.bind(null, id, revision), {} as CashbookActionState);
    async function action(name: TransitionName) { if (pending)
        return; setPending(true); setError(""); try {
        const result = await transitionCashbookAction(id, revision, name, { secondSignerId: Number(second) || undefined, comment, date, done: !officeDone });
        if (result.error)
            setError(result.error);
        else {
            setDialog(null);
            router.refresh();
        }
    }
    finally {
        setPending(false);
    } }
    const changed = fields.filter(f => (corrected[f.key] ?? "") !== (data[f.key] ?? ""));
    const value: EntryContext = { ...props, bookingYear, dirty, pending, error, setDialog, openFlag: () => { setFlagConfirmation(""); setDialog("flag"); }, action, secondPlace, setSecondPlace, secondDate, setSecondDate, prepareSignature, uploadAction, uploadState, uploadPending };
    const shown = (key: keyof CashbookPayment, payment: CashbookPayment) => key === "amount" ? formatCents(payment.amount) : String(payment[key] ?? "") || "—";
    return <Context.Provider value={value}>
    <div data-live-refresh-managed data-live-refresh-dirty={signatureDirty} data-live-refresh-block={pending || !!signaturePreview || signatureDirty || correcting || dialog === "date" || dialog === "confirmDate"}>{children}</div>
    {signaturePreview && <PdfViewerModal open onClose={() => {setSignaturePreview(null);router.refresh();}} src={`/api/cashbook/${id}/file?file=${signaturePreview.fileId}`} filename="Anweisungsformular.pdf" mime="application/pdf" attachmentId={id} editable signOnly hasCert={hasCert} activeSignatureSlotId={activeSignatureSlotId} sourceVersion={String(signaturePreview.revision)} saveAction={input => signCashbookAction(id,signaturePreview.revision,input)}/>}
 <Modal portal manageFocus open={dialog === "submit"} onClose={() => setDialog(null)} title="Zur Unterschrift vorlegen"><div className="space-y-4">{error && <p role="alert" className="text-red-700">{error}</p>}<p className="text-sm">Mit der Übergabe werden alle Angaben und Unterlagen eingefroren. Die zweite Person ergänzt ihren eigenen Ort und ihr Datum, kann unterschreiben oder den Vorgang mit Begründung zurückgeben.</p><div className="flex flex-col gap-2 sm:flex-row sm:items-center"><div className="min-w-0 flex-1"><Select ariaLabel="Zweite unterschreibende Person" searchable portal disabled={!!defaultSecond && !chooseSecond} value={second} onChange={setSecond} options={[{ value: "", label: "Zweite unterschreibende Person auswählen" }, ...writers.map(u => ({ value: String(u.id), label: u.name }))]}/></div>{!!defaultSecond && !chooseSecond && <button type="button" className="btn-secondary shrink-0" onClick={() => { setChooseSecond(true); setSecond(""); }}>Anderer Person zuweisen</button>}</div><ConfirmFooter><button disabled={pending || !second} className="btn-primary" onClick={() => void action("submit")}>Verbindlich vorlegen</button></ConfirmFooter></div></Modal>
 <Modal portal manageFocus open={dialog === "return"} onClose={() => setDialog(null)} title="Zur Überarbeitung zurückgeben">{error && <p role="alert" className="text-red-700">{error}</p>}<label className="block text-sm">Begründung (Pflichtfeld)<textarea className="input mt-1" rows={4} value={comment} onChange={e => setComment(e.target.value)} maxLength={4000}/></label><ConfirmFooter><button disabled={pending || !comment.trim()} className="btn-primary" onClick={() => void action("return")}>Begründet zurückgeben</button></ConfirmFooter></Modal>
 <Modal portal manageFocus open={dialog === "date"} onClose={() => setDialog(null)} title="Buchungstag auswählen"><p className="mb-4 text-sm">Wähle einen Buchungstag aus dem Kalenderjahr {bookingYear}. Vor dem verbindlichen Speichern bestätigst du das Datum noch einmal.</p><DatePicker {...cashbookDateBounds(bookingYear)} portal ariaLabel="Buchungstag" value={date} onChange={setDate}/><ConfirmFooter><button disabled={pending || !date} className="btn-primary" onClick={() => { setError(""); setDialog("confirmDate"); }}>Weiter zur Bestätigung</button></ConfirmFooter></Modal>
 <ConfirmDialog open={dialog === "confirmDate"} title="Buchungstag verbindlich speichern" message={`${bookingNumber ?? `Vorgang #${id}`}: ${date.split("-").reverse().join(".")}. Das Datum kann anschließend nicht mehr geändert werden.`} confirmLabel="Buchungstag speichern" disabled={pending} error={error} onClose={() => { if (!pending) setDialog("date"); }} onConfirm={() => { void action("bookingDate").catch(() => setError("Der Buchungstag konnte nicht gespeichert werden. Bitte erneut versuchen.")); }}/>

 <Modal portal manageFocus open={dialog === "flag"} onClose={() => setDialog(null)} title="Anweisung im Notfall als falsch markieren"><div className="space-y-4"><p className="text-sm text-red-800">Nur für den absoluten Notfall: Diese offene Anweisung wird für die Bürokraft rot hervorgehoben. Vor der Bearbeitung ist Rücksprache erforderlich. Die Markierung bleibt dokumentiert; Buchungswerte und Unterlagen werden dadurch weder geändert noch storniert.</p><label className="block text-sm">Hinweis für die Bürokraft (optional)<textarea className="input mt-1" rows={3} maxLength={4000} value={flagReason} onChange={e => setFlagReason(e.target.value)}/></label><label className="block text-sm">Zur Bestätigung MARKIEREN eingeben<input className="input mt-1" value={flagConfirmation} onChange={e => setFlagConfirmation(e.target.value)}/></label>{error && <p role="alert" className="text-red-700">{error}</p>}<ConfirmFooter><button type="button" className="btn-secondary" onClick={() => setDialog(null)}>Abbrechen</button><button className="btn-danger" disabled={pending || flagConfirmation !== "MARKIEREN"} onClick={async () => { if(pending)return;setPending(true);setError("");try{const result=await markCashbookInstructionIncorrectAction(id,revision,flagConfirmation,flagReason);if(result.error)setError(result.error);else{setDialog(null);router.refresh();}}finally{setPending(false);} }}>Verbindlich als falsch markieren</button></ConfirmFooter></div></Modal>
 <ConfirmDialog open={dialog === "resolveFlag"} onClose={() => setDialog(null)} title="Rücksprache als geklärt markieren" message="Ist die Rücksprache abgeschlossen? Der rote Hinweis verschwindet aus den Übersichten und den Vorgangsdetails. Markierung und Klärung bleiben im Aktivitätsverlauf dokumentiert; die Buchungswerte bleiben unverändert." confirmLabel="Rücksprache geklärt" disabled={pending} onConfirm={() => void action("resolveFlag")}/>
 <ConfirmDialog open={dialog === "authorize"} onClose={() => setDialog(null)} title="Anweisung erteilen" message="Diese Anweisung jetzt verbindlich buchen? Alle Werte und Unterlagen bleiben danach unveränderlich erhalten." confirmLabel="Anweisung erteilen" disabled={pending} onConfirm={() => void action("authorize")}/>
 <ConfirmDialog open={dialog === "correction"} onClose={() => setDialog(null)} title="Korrekturbuchung anlegen" message="Die Originalbuchung bleibt unverändert erhalten. Eine Korrekturbuchung wird zusätzlich gespeichert und muss begründet werden. Möchtest du fortfahren?" confirmLabel="Korrektur vorbereiten" onConfirm={() => { setDialog(null); setCorrecting(true); }}/>
 {/* Korrektur: Bearbeitung und verbindliche Bestätigung als zwei Schritte im selben Dialog. */}
 <Modal portal manageFocus maxWidth={review ? "max-w-2xl" : "max-w-4xl"} open={correcting} onClose={() => { if (pending) return; if (review) setReview(false); else setCorrecting(false); }} title={review ? "Korrekturbuchung verbindlich bestätigen" : `Korrekturbuchung zu ${bookingNumber ?? `Vorgang #${id}`}`}>
  {review ? <div className="space-y-4">{error && <p role="alert" className="text-red-700">{error}</p>}<p className="text-sm">Die folgenden Werte ändern sich. Die Originalbuchung und alle früheren Korrekturen bleiben erhalten.</p><dl className="divide-y divide-subtle rounded-lg border border-subtle">{changed.map(f => <div key={f.key} className="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)] sm:gap-3"><dt className="font-medium text-primary">{f.label}</dt><dd className="break-all text-muted"><span className="sr-only">Vorher: </span><span aria-hidden className="text-xs sm:hidden">Vorher: </span><s>{shown(f.key, data)}</s></dd><dd className="break-all font-medium text-primary"><span className="sr-only">Nachher: </span><span aria-hidden className="text-xs font-normal text-muted sm:hidden">Nachher: </span>{shown(f.key, corrected)}</dd></div>)}</dl><p className="break-words rounded-lg bg-neutral-50 p-3 text-sm">Begründung: {reason}</p><label className="block text-sm">Zur Bestätigung BESTÄTIGEN eingeben<input className="input mt-1" value={confirmation} onChange={e => setConfirmation(e.target.value)}/></label><ConfirmFooter><button type="button" className="btn-secondary" disabled={pending} onClick={() => setReview(false)}>Zurück zur Bearbeitung</button><button className="btn-primary" disabled={pending || confirmation !== "BESTÄTIGEN"} onClick={async () => { setPending(true); const result = await correctCashbookAction(id, revision, corrected, reason, confirmation); setPending(false); if (result.error)
        setError(result.error);
    else if (result.id)
        router.push(`/intern/kassenbuch/vorgang/${result.id}`); }}>Korrekturbuchung endgültig anlegen</button></ConfirmFooter></div>
  : <div className="space-y-5"><div className="grid gap-6 lg:grid-cols-2"><div className="rounded-lg bg-neutral-50 p-4"><h3 className="mb-4 text-sm font-semibold text-primary">Unveränderliche Originalwerte</h3><dl className="space-y-3">{fields.map(f => <div key={f.key}><dt className="text-xs font-medium text-muted">{f.label}</dt><dd className={clsx("break-all text-sm text-primary", f.key === "amount" && "font-semibold tabular-nums")}>{f.key === "amount" ? formatCents(data.amount) : data[f.key] || "—"}</dd></div>)}</dl></div><div><h3 className="mb-4 text-sm font-semibold text-primary">Neue Werte</h3><PaymentFields kind={kind} value={corrected} onChange={setCorrected} budgetTitles={budgetTitles} preservedTitle={data.budgetTitle}/></div></div><label className="block text-sm">Begründung (Pflichtfeld)<textarea rows={4} className="input mt-1" value={reason} onChange={e => setReason(e.target.value)} maxLength={4000}/></label><ConfirmFooter><button type="button" className="btn-secondary" onClick={() => setCorrecting(false)}>Abbrechen</button><button className="btn-primary" disabled={!reason.trim() || !changed.length} onClick={() => setReview(true)}>Korrekturbuchung prüfen</button></ConfirmFooter></div>}
 </Modal>
 </Context.Provider>;
}

type Act = { key: string; label: string; onClick: () => void; disabled?: boolean };

/**
 * „Nächster Schritt“ (DESIGN.md §8.10): what the current person can do now.
 * Exactly one primary action; further actions are secondary.
 */
export function EntryTaskBox({ className }: { className?: string }) {
    const c = useEntry();
    const { state, canDraft, canSecond, canWrite, isOffice, officeDone, firstSigned, secondSigned, hasForm, dirty, pending, bookingDate, canResolveFlag, setDialog, action } = c;
    const signing = (canDraft && hasForm && !firstSigned) || (canSecond && !secondSigned);
    let tone: "brand" | "neutral" | "danger" | "success" = "brand", icon: LucideIcon = ArrowRight, eyebrow = "Du bist dran", headline = "", text = "";
    const primary: Act[] = [], secondary: Act[] = [];
    if (canResolveFlag) primary.push({ key: "resolveFlag", label: "Rücksprache geklärt", onClick: () => setDialog("resolveFlag"), disabled: pending });
    if (canDraft) {
        if (!hasForm) { headline = "Anweisungsformular erstellen"; text = "Prüfe die Angaben und erstelle das Anweisungsformular. Danach unterschreibst du es hier."; }
        else if (!firstSigned) { headline = "Erste Unterschrift"; }
        else { headline = "Zur Unterschrift vorlegen"; text = "Deine Unterschrift ist gespeichert. Lege den Vorgang jetzt der zweiten Person vor."; primary.push({ key: "submit", label: "Zur Unterschrift vorlegen", onClick: () => setDialog("submit"), disabled: !firstSigned || pending || dirty }); }
    } else if (canSecond) {
        headline = secondSigned ? "Anweisung erteilen" : "Zweite Unterschrift";
        if (secondSigned) { text = "Beide Unterschriften liegen vor. Mit der Anweisung wird der Vorgang verbindlich gebucht."; primary.push({ key: "authorize", label: "Anweisung erteilen", onClick: () => setDialog("authorize"), disabled: !secondSigned || pending }); }
        secondary.push({ key: "return", label: "Zur Überarbeitung zurückgeben", onClick: () => setDialog("return") });
    } else if (state === "posted") {
        if (canWrite && !bookingDate) { headline = "Buchungstag eintragen"; text = `Trage den Tag ein, an dem die Zahlung gebucht wurde (Kalenderjahr ${c.bookingYear}).`; primary.push({ key: "date", label: "Buchungstag festlegen", onClick: () => setDialog("date") }); }
        if (isOffice) {
            if (!officeDone && !headline) { headline = "Anweisung ausführen"; text = "Markiere die Anweisung als erledigt, sobald die Zahlung ausgeführt ist."; }
            (officeDone ? secondary : primary).push({ key: "office", label: officeDone ? "Wieder als offen markieren" : "Als erledigt markieren", onClick: () => void action("office"), disabled: pending });
        }
        if (canWrite) secondary.push({ key: "correction", label: "Korrekturbuchung anlegen", onClick: () => setDialog("correction") });
        if (!headline) { tone = "success"; icon = CircleCheck; eyebrow = "Stand"; headline = c.isCorrection ? "Korrektur gebucht" : c.kind === "income" ? "Einnahme gebucht" : officeDone ? "Abgeschlossen" : bookingDate ? "Gebucht" : "Angewiesen"; text = c.isCorrection ? "Diese Korrekturbuchung ist verbindlich gespeichert." : c.kind === "income" ? "Diese Einnahme ist verbindlich gebucht." : officeDone ? "Die Anweisung ist gebucht und von der Bürokraft erledigt." : bookingDate ? "Die Anweisung ist gebucht." : "Die Anweisung ist erteilt; der Buchungstag fehlt noch."; }
    } else {
        tone = "neutral"; eyebrow = "Stand";
        headline = state === "submitted" ? "Liegt zur zweiten Unterschrift vor" : "Entwurf in Bearbeitung";
        text = state === "submitted" ? (c.secondSignerName ? `Zugewiesen an ${c.secondSignerName}.` : "Noch keine zweite Person zugewiesen.") : "Nur die anlegende Person kann den Entwurf bearbeiten, unterschreiben und vorlegen.";
    }
    if (canResolveFlag) { tone = "danger"; icon = TriangleAlert; eyebrow = "Zuerst"; headline = "Rücksprache halten"; text = "Nach erfolgter Rücksprache den Hinweis als geklärt markieren. Erst danach mit der Bearbeitung fortfahren."; }
    if (signing && !canResolveFlag) icon = PenLine;
    const [main, ...rest] = primary;
    const buttons = [...rest, ...secondary];
    const statusText = state === "draft" ? "Nach Änderungen müssen Formular und Unterschriften neu erstellt werden." : state === "submitted" ? "Zur Unterschrift vorgelegt: Inhalte und Unterlagen sind bis zu einer begründeten Rückgabe gesperrt." : "Gebucht: Die Buchungswerte sind unveränderlich. Änderungen erfolgen ausschließlich als verknüpfte Korrekturbuchung.";
    return <section aria-label="Nächster Schritt" className={clsx("card overflow-hidden", className)}>
        <div className={clsx("space-y-1 px-5 pb-4 pt-5", tone === "brand" && "bg-brand-50/70", tone === "danger" && "bg-danger-50", tone === "success" && "bg-success-50/60")}>
            <p className={clsx("flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide", tone === "brand" ? "text-brand-700" : tone === "danger" ? "text-danger-700" : tone === "success" ? "text-success-700" : "text-muted")}><Icon icon={icon} size={14}/>{eyebrow}</p>
            <h2 className={clsx("text-lg font-bold tracking-tight", tone === "danger" ? "text-danger-800" : "text-primary")}>{headline}</h2>
            {text && <p className="text-sm text-secondary">{text}</p>}
        </div>
        <div className="space-y-4 border-t border-subtle px-5 py-4">
            {signing && <div className="space-y-3"><h3 className="text-sm font-semibold text-primary">Ort und Datum der Unterschrift</h3><p className="text-small text-muted">Mit „Signieren“ öffnet sich die Anweisungsanordnung. Klicke dort einfach auf dein Unterschriftsfeld (oder ziehe bei Bedarf über „Signieren“ einen eigenen Bereich auf).</p><label className="block text-sm">Ort der Unterschrift<input className="input mt-1" value={c.secondPlace} maxLength={200} onChange={e => c.setSecondPlace(e.target.value)}/></label><div><p className="mb-1 text-sm">Datum der Unterschrift</p><DatePicker ariaLabel="Datum der Unterschrift" portal value={c.secondDate} onChange={c.setSecondDate}/></div><button className="btn-primary w-full" disabled={pending || dirty || !hasForm || !c.secondPlace.trim() || !c.secondDate} onClick={() => void c.prepareSignature()}>Signieren</button></div>}
            {main && <button className={clsx(signing ? "btn-secondary" : "btn-primary", "btn-wrap w-full")} disabled={main.disabled} onClick={main.onClick}>{main.label}</button>}
            {(hasForm && !dirty || buttons.length > 0) && <div className="flex flex-col gap-2">
                {hasForm && !dirty && <AttachmentLink id={c.id} filename="Anweisungsformular.pdf" mime="application/pdf" src={`/api/cashbook/${c.id}/file?revision=${c.revision}`} editable={false} label="Formular ansehen" className="btn-secondary btn-wrap w-full"/>}
                {buttons.map(button => <button key={button.key} className="btn-secondary btn-wrap w-full" disabled={button.disabled} onClick={button.onClick}>{button.label}</button>)}
            </div>}
            {dirty && <p className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-800">Bitte geänderte Angaben zuerst speichern und das Formular neu generieren. Unterschreiben und Vorlegen verwenden ausschließlich gespeicherte Werte.</p>}
            {c.error && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-red-700">{c.error}</p>}
            <p className="text-small text-muted">{statusText}</p>
        </div>
    </section>;
}

/** Emergency flag (danger zone). Renders nothing without permission. */
export function EntryDangerZone() {
    const c = useEntry();
    if (!c.canFlag) return null;
    return <div className="space-y-3 p-5"><div><h2 className="text-sm font-semibold text-danger-800">Notfall</h2><p className="mt-0.5 text-small text-muted">Nur wenn diese offene Anweisung falsch ist. Die Bürokraft sieht danach einen roten Hinweis; Buchungswerte bleiben unverändert.</p></div><button className="btn-danger-outline btn-wrap w-full" onClick={c.openFlag}>Anweisung als falsch markieren</button></div>;
}
