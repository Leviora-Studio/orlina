// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import type { ReactNode } from "react";
import { Check, FilePen, Send, Stamp, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { and as trashAnd, eq, desc } from "drizzle-orm";
import { Stepper } from "@/components/ui/Stepper";
import { Badge, type Tone } from "@/components/ui/Badge";
import { Callout } from "@/components/ui/Callout";
import { BackLink } from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/PageHeader";
import { MeetingLinkSelect } from "@/components/meetings/MeetingLinkSelect";
import { meetingOptions } from "@/lib/meetings/card-links";
import { entryWithDocuments } from "@/lib/cashbook/documents";
import { activeRows } from "@/lib/trash-visibility";
import { db } from "@/lib/db";
import { cashbookEntries, cashbookActivity, users } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { cashbookWriters, requireCashbookEntry } from "@/lib/cashbook/access";
import { cashbookCandidates } from "@/lib/cashbook/projection";
import { buildCardNumber } from "@/lib/numbering";
import { formatDateTime } from "@/lib/dates";
import { hasOpenCashbookFlag } from "@/lib/cashbook-types";
import { formatCents } from "@/lib/money";
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { PaymentEditor } from "@/components/cashbook/PaymentEditor";
import { CashbookDraftProvider } from "@/components/cashbook/DraftContext";
import { ActivityDetails } from "@/components/cashbook/ActivityDetails";
import { CashbookArchiveStatus } from "@/components/cashbook/CashbookArchiveStatus";
import { EntryControls, EntryDangerZone, EntryTaskBox } from "@/components/cashbook/EntryControls";
import { EntryDocuments } from "@/components/cashbook/EntryDocuments";
import { WorkingFiles } from "@/components/cashbook/WorkingFiles";
import { canAddWorkingFiles, canRemoveWorkingFile, listWorkingFiles } from "@/lib/cashbook/working-files";
import { cashbookInvoiceDuplicates } from "@/lib/e-invoice/duplicates";
import { asInvoiceSummary } from "@/lib/e-invoice/summary";
import { CopyValue } from "@/components/cashbook/CopyValue";

const labels: Record<string, string> = { nextcloud_archived:"Nach Nextcloud archiviert",nextcloud_archive_failed:"Nextcloud-Archivierung fehlgeschlagen", income: "Einnahme gebucht", created: "Vorgang angelegt", edited: "Angaben bearbeitet", generated: "Anweisungsformular erstellt", signed: "Unterschrift gespeichert", signature_prepared: "Ort und Datum für die Unterschrift eingetragen", emergency_flag: "Anweisung im Notfall als falsch markiert", resolveFlag: "Rücksprache geklärt", submit: "Zur Unterschrift vorgelegt", return: "Zur Überarbeitung zurückgegeben", authorize: "Anweisung erteilt", office: "Bürostatus geändert", bookingDate: "Buchungstag eingetragen", correction: "Korrekturbuchung angelegt", receipt_uploaded: "Quittung hochgeladen", working_file_added: "Bearbeitungshilfe hochgeladen", working_file_removed: "Bearbeitungshilfe gelöscht", working_link_added: "Link als Bearbeitungshilfe hinzugefügt", working_link_removed: "Link aus den Bearbeitungshilfen entfernt",receipt_removed:"Quittung aus Entwurf entfernt", documents_added:"Buchungsunterlagen ergänzt",meeting_link:"Sitzung zugeordnet", year_move:"In ein anderes Kassenbuch übernommen" };
/** Ereignisse, die im Verlauf als Meilensteine hervorgehoben werden. */
const milestones = new Set(["created", "income", "submit", "authorize", "bookingDate", "correction"]);
const dateDe = (value: string) => value.split("-").reverse().join(".");
const groupedIban = (iban: string) => iban.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ");

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
    return <div className={`min-w-0 ${className ?? ""}`}><dt className="text-xs font-medium text-muted">{label}</dt><dd className="mt-0.5 break-words text-sm text-primary">{children}</dd></div>;
}

export default async function CashbookEntryPage({ params }: {
    params: Promise<{
        id: string;
    }>;
}) {
    const user = await requireUser();
    let access;
    try {
        access = await requireCashbookEntry(user, Number((await params).id));
    }
    catch {
        return <section className="card p-5">Sie haben nicht die nötigen Rechte für diesen Kassenbuchvorgang.</section>;
    }
    const { book, permission } = access;
    const entry = await entryWithDocuments(access.entry);
    const writable = ["manage", "write"].includes(permission), canDraft = writable && entry.state === "draft" && entry.creatorId === user.id;
    const [original] = entry.correctsId ? await db.select({ id:cashbookEntries.id, bookingNumber:cashbookEntries.bookingNumber }).from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.id,entry.correctsId))) : [];
    const [correction] = await db.select({ id: cashbookEntries.id, bookingNumber:cashbookEntries.bookingNumber }).from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.correctsId, entry.id)));
    const people = Object.fromEntries((await db.select({ id: users.id, name: users.name, username: users.username }).from(users)).map(u => [String(u.id), u.name || u.username]));
    const activities = await db.select({ event: cashbookActivity, name: users.name, username: users.username }).from(cashbookActivity).innerJoin(users, eq(users.id, cashbookActivity.userId)).where(trashAnd(activeRows.cashbookActivity, eq(cashbookActivity.entryId, entry.id))).orderBy(desc(cashbookActivity.createdAt), desc(cashbookActivity.id));
    const isIncome = entry.kind === "income";
    const budgetTitles = await getCashbookBudgetTitles(book, isIncome ? "income" : "expense");
    const invoiceDuplicates = await cashbookInvoiceDuplicates(entry);
    const workingFiles = await listWorkingFiles(entry.id);
    const writers = writable ? await cashbookWriters(book) : [];
    const hasForm = entry.files.some(f => ["form", "prepared", "signed"].includes(f.kind) && !f.obsolete);
    const isCorrection = entry.correctsId != null;
    const flagOpen = hasOpenCashbookFlag(entry);
    const titleMissing = entry.state === "posted" && !correction && book.accountId != null && budgetTitles.length > 0 && !budgetTitles.some(option => option.value === entry.data.budgetTitle);
    const titleLabel = budgetTitles.find(option => option.value === entry.data.budgetTitle)?.label;

    // Fortschritt: Personen und Zeitpunkte stammen aus Vorgang und Aktivitätsverlauf (nur Anzeige).
    const latest = (type: string) => activities.find(({ event }) => event.type === type);
    const actor = (row?: (typeof activities)[number]) => row ? row.name || row.username : null;
    const when = (date?: Date | string | null) => date ? new Date(date).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" }) : null;
    const detail = (...parts: (string | null | undefined)[]) => { const shown = parts.filter(Boolean); return shown.length ? <>{shown.map((part, index) => <span key={index} className="block">{part}</span>)}</> : undefined; };
    const creatorName = people[String(entry.creatorId)] ?? null;
    const secondSignerName = entry.secondSignerId != null ? people[String(entry.secondSignerId)] ?? null : null;
    const officeName = book.config.officeId ? people[String(book.config.officeId)] ?? null : null;
    const submitted = entry.state === "submitted" || entry.state === "posted";
    const impliedStep = entry.state === "posted" ? 4 : entry.state === "submitted" ? 2 : 0;
    const stepDone = isCorrection || isIncome ? [true, !!entry.bookingDate] : [true, !!entry.firstSignedAt, submitted, !!entry.secondSignedAt, entry.state === "posted", !!entry.officeDone, !!entry.bookingDate].map((done, index) => done || index <= impliedStep);
    const steps = isCorrection || isIncome
        ? [{ label: "Gebucht", detail: detail(creatorName, when(entry.createdAt)) }, { label: "Buchungstag", detail: detail(entry.bookingDate ? dateDe(entry.bookingDate) : null) }]
        : [
            { label: "Entwurf", detail: detail(creatorName, when(entry.createdAt)) },
            { label: "Erste Unterschrift", detail: entry.firstSignedAt ? detail(creatorName, when(entry.firstSignedAt)) : undefined },
            { label: "Vorgelegt", detail: submitted ? detail(secondSignerName ? `an ${secondSignerName}` : null, when(latest("submit")?.event.createdAt)) : undefined },
            { label: "Zweite Unterschrift", detail: entry.secondSignedAt ? detail(secondSignerName, when(entry.secondSignedAt)) : undefined },
            { label: "Angewiesen", detail: entry.authorizedAt ? detail(actor(latest("authorize")) ?? secondSignerName, when(entry.authorizedAt)) : undefined },
            { label: "Überweisung ausgeführt", detail: entry.officeDone ? detail(actor(latest("office")) ?? officeName, when(latest("office")?.event.createdAt)) : undefined, done: !!entry.officeDone },
            { label: "Buchungstag", detail: detail(entry.bookingDate ? dateDe(entry.bookingDate) : null), done: !!entry.bookingDate },
        ];
    const currentStep = stepDone.findIndex(done => !done) === -1 ? stepDone.length : stepDone.findIndex(done => !done);

    const stateBadge: { tone: Tone; icon: typeof Check; label: string } = entry.state === "draft" ? { tone: "neutral", icon: FilePen, label: "Entwurf" }
        : entry.state === "submitted" ? { tone: "warning", icon: Send, label: "Vorgelegt" }
        : isIncome ? { tone: "success", icon: Check, label: "Gebucht" }
        : entry.officeDone ? { tone: "success", icon: Check, label: "Erledigt" }
        : { tone: "brand", icon: Stamp, label: isCorrection ? "Gebucht" : "Angewiesen" };
    const reference = entry.data.number || null;
    const title = entry.bookingNumber ?? reference ?? `Vorgang #${entry.id}`;

    return <div className="mx-auto max-w-detail">
        <BackLink href={`/intern/kassenbuch/${book.id}`}>{book.name}</BackLink>
        <PageHeader
            title={<span className="tabular-nums">{title}</span>}
            badges={<span className="flex flex-wrap items-center gap-1.5 text-base font-normal tracking-normal"><Badge tone={stateBadge.tone} icon={stateBadge.icon}>{stateBadge.label}</Badge>{isIncome && <Badge tone="success">Einnahme</Badge>}{isCorrection && <Badge tone="warning">Korrektur</Badge>}{correction && <Badge tone="neutral">Originalstand</Badge>}{entry.data.business && <Badge tone="neutral">Geschäftsbedarf</Badge>}{flagOpen && <Badge tone="danger" icon={TriangleAlert}>Rücksprache erforderlich</Badge>}</span>}
            meta={<><span>Vorgang #{entry.id}</span>{entry.bookingNumber && reference && <span>{entry.data.business ? "Geschäftsbedarf" : "Antrag"} {reference}</span>}<span>Angelegt {formatDateTime(entry.createdAt, "medium")}{creatorName ? ` von ${creatorName}` : ""}</span></>}
        />
        <div className="space-y-6">
            {flagOpen && <Callout role="alert" tone="danger" icon={TriangleAlert} className="border-danger-300 px-5 py-4" title={<span className="text-base">Als falsch markiert – Rücksprache erforderlich</span>}>
                <p>Diese Anweisung wurde von {people[String(entry.flaggedBy)] ?? "einer schreibberechtigten Person"} am {formatDateTime(entry.flaggedAt!)} als falsch markiert. Bitte vor der Bearbeitung Rücksprache halten.</p>
                {entry.flagReason && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-surface/70 px-3 py-2 text-danger-900">{entry.flagReason}</p>}
            </Callout>}
            {titleMissing && <Callout role="alert" tone="danger" title="Haushaltstitel fehlt im Haushaltsplan">Der {isIncome ? "Einnahmetitel" : "Haushaltstitel"} {entry.data.budgetTitle} ist im Haushaltsplan dieses Kassenbuchjahres nicht vorhanden. Bitte mit einer Korrekturbuchung auf einen verfügbaren Titel umbuchen.</Callout>}
            <section className="card px-5 py-4" aria-label="Fortschritt des Vorgangs"><Stepper label="Fortschritt des Vorgangs" steps={steps} current={currentStep} /></section>
            <CashbookDraftProvider>
                <EntryControls key={entry.revision} kind={entry.kind} creatorRole={entry.role} budgetTitles={writable ? budgetTitles : []} secondPreparation={entry.files.filter(f => (f.kind === "form" || f.kind === "prepared" || f.kind === "signed") && !f.obsolete && f.signatureDetails?.userId === user.id).at(-1)?.signatureDetails} id={entry.id} revision={entry.revision} state={entry.state} data={entry.data} canDraft={canDraft} canSecond={writable && entry.state === "submitted" && entry.secondSignerId === user.id} canWrite={writable} canResolveFlag={flagOpen && (writable || book.config.officeId === user.id)} canFlag={writable && !isIncome && entry.state === "posted" && entry.correctsId == null && !entry.officeDone && !entry.flaggedAt} isOffice={!isIncome && book.config.officeId === user.id && entry.correctsId == null} officeDone={entry.officeDone} firstSigned={!!entry.firstSignedAt} secondSigned={!!entry.secondSignedAt} hasForm={hasForm} hasCert={!!user.certP12Enc} writers={writers.filter(u => u.id !== entry.creatorId).map(u => ({ id: u.id, name: u.name || u.username }))} defaultSecond={writers.some(u => u.id !== entry.creatorId && u.id === (entry.role === "speaker" ? book.config.financeId : book.config.speakerId)) ? (entry.role === "speaker" ? book.config.financeId : book.config.speakerId) : null} bookingDate={entry.bookingDate} bookingNumber={entry.bookingNumber} bookingYear={book.year} secondSignerName={secondSignerName} isCorrection={isCorrection}>
                    {/* Mobil: nächster Schritt → Inhalt → Details. Ab lg: Inhalt links, Seitenleiste rechts. */}
                    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr]">
                        <EntryTaskBox className="self-start lg:col-start-2 lg:row-start-1" />
                        <div className="min-w-0 space-y-6 lg:col-start-1 lg:row-span-2 lg:row-start-1">
                            {canDraft ? <PaymentEditor title="Zahlung" businessInvoices={entry.files.flatMap(f => f.kind === "receipt" && !f.obsolete && !f.sourceAttachmentId && f.invoice ? [f.invoice] : [])} budgetTitles={budgetTitles} hasForm={hasForm} bookId={book.id} entryId={entry.id} revision={entry.revision} initial={entry.data} role={book.config.speakerId === user.id ? "speaker" : book.config.financeId === user.id ? "finance" : entry.role} candidates={await cashbookCandidates(user, book)} previewNumber={buildCardNumber(book.config.numbering, book.nextNumber)}/> : <section className="card p-5">
                                <h2 className="mb-4 text-base font-semibold text-primary">{isIncome ? "Einnahme" : "Zahlung"}</h2>
                                <div className="flex flex-wrap items-end gap-x-10 gap-y-4 border-b border-subtle pb-5">
                                    <div><p className="text-xs font-medium text-muted">Betrag</p><p className={`mt-0.5 text-2xl font-semibold tabular-nums tracking-tight ${isIncome ? "text-success-700" : "text-primary"}`}>{isIncome ? "+ " : ""}{formatCents(entry.data.amount)}</p></div>
                                    <div className="min-w-0"><p className="text-xs font-medium text-muted">{isIncome ? "Einnahmetitel" : "Haushaltstitel"}</p><p className={`mt-0.5 break-words text-sm font-medium ${titleMissing ? "text-danger-700" : "text-primary"}`}>{titleLabel ?? (entry.data.budgetTitle || "—")}</p></div>
                                    <div><p className="text-xs font-medium text-muted">Buchungstag</p><p className={`mt-0.5 text-sm font-medium tabular-nums ${entry.bookingDate ? "text-primary" : "text-muted"}`}>{entry.bookingDate ? dateDe(entry.bookingDate) : "Noch nicht eingetragen"}</p></div>
                                </div>
                                <dl className="grid gap-x-6 gap-y-4 pt-5 sm:grid-cols-2">
                                    <Field label={isIncome ? "Erhalten von" : "Kontoinhaber"}>{entry.data.holder || "—"}</Field>
                                    {!isIncome && <Field label="IBAN">{entry.data.iban ? <span className="flex items-center gap-1"><span className="break-all font-mono text-[13px]">{groupedIban(entry.data.iban)}</span><CopyValue value={entry.data.iban.replace(/\s/g, "")} label="IBAN kopieren"/></span> : "—"}</Field>}
                                    {!isIncome && <Field label="Bank">{entry.data.bank || "—"}</Field>}
                                    {entry.authorizedAt && <Field label={isIncome ? "Gebucht am" : "Anweisung erteilt"}>{formatDateTime(entry.authorizedAt)}</Field>}
                                    <Field label="Verwendungszweck" className="sm:col-span-2"><span className="whitespace-pre-wrap">{entry.data.purpose || "—"}</span></Field>
                                </dl>
                            </section>}
                            <section className="card">
                                <div className="px-5 pt-5"><h2 className="text-base font-semibold text-primary">Bezug</h2></div>
                                <dl className="grid gap-x-6 gap-y-4 px-5 py-4 sm:grid-cols-2">
                                    {isIncome ? <Field label="Art">Einnahme (direkt gebucht, ohne Anweisung)</Field> : <Field label={entry.data.business ? "Geschäftsbedarf" : "Antrag"}><span className="tabular-nums">{reference ?? "—"}</span></Field>}
                                    <Field label="Kassenbuch">{book.name}<span className="block text-xs text-muted">Kalenderjahr {book.year}</span></Field>
                                </dl>
                                {(isCorrection || correction) && <div className="space-y-3 border-t border-subtle px-5 py-4">
                                    <h3 className="text-xs font-medium text-muted">Korrekturkette</h3>
                                    {isCorrection && <p className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900">Korrekturbuchung zu <Link className="font-medium underline" href={`/intern/kassenbuch/vorgang/${entry.correctsId}`}>{original?.bookingNumber ?? "unbekannte Buchung"}</Link>. Begründung: {entry.correctionReason}</p>}
                                    {correction && <p className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-900">Dieser Originalstand bleibt erhalten. Aktueller Folgestand: <Link className="font-medium underline" href={`/intern/kassenbuch/vorgang/${correction.id}`}>{correction.bookingNumber}</Link></p>}
                                </div>}
                                {!isIncome && <div className="border-t border-subtle [&>div]:px-5 [&>div]:py-4">
                                    <MeetingLinkSelect embedded kind="cashbook" id={entry.id} revision={entry.documentState.revision} currentId={entry.documentState.overrideId} currentLabel={entry.meeting?`${entry.meeting.area} · ${entry.meeting.title}${entry.meeting.date?` · ${dateDe(entry.meeting.date)}`:""}`:null} options={writable?await meetingOptions(user):[]} canWrite={writable} hasProtocol={entry.files.some(f=>f.kind==="protocol"&&!f.obsolete)}/>
                                </div>}
                            </section>
                            <EntryDocuments files={entry.files.map(f => ({ id: f.id, filename: f.filename, mime: f.mime, obsolete: f.obsolete, kind: f.kind, originalOf: f.originalOf, invoice: asInvoiceSummary(f.invoice), duplicates: invoiceDuplicates.get(f.id) }))} notice={entry.documentState.error ? <p role="alert" className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">Unterlagen werden erneut vorbereitet: {entry.documentState.error}</p> : null}/>
                            <WorkingFiles entryId={entry.id} canAdd={canAddWorkingFiles(permission, !!book.closedAt)} files={workingFiles.map(f => ({ id: f.id, filename: f.filename, size: f.size, url: f.url, uploadedAt: f.uploadedAt.toISOString(), uploader: f.uploadedBy != null ? people[String(f.uploadedBy)] ?? null : null, canRemove: canRemoveWorkingFile(permission, !!book.closedAt, user.id, f.uploadedBy) }))} />
                            <section className="card p-5">
                                <h2 className="mb-4 text-base font-semibold text-primary">Aktivitätsverlauf</h2>
                                <ol className="relative space-y-5 border-l border-subtle pl-5">{activities.map(({ event, name, username }) => <li key={event.id} className="relative">
                                    <span className={`absolute -left-[1.6rem] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-surface ${event.type === "emergency_flag" || event.type === "nextcloud_archive_failed" ? "bg-danger-600" : milestones.has(event.type) ? "bg-brand-600" : "bg-neutral-300"}`} aria-hidden/>
                                    <div className="rounded-lg">
                                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5"><p className="text-sm font-semibold text-primary">{labels[event.type] ?? event.type} <span className="font-normal text-muted">· {event.type.startsWith("nextcloud_")?"System":name || username}</span></p><p className="text-xs tabular-nums text-muted">{formatDateTime(event.createdAt, "medium")}</p></div>
                                        <ActivityDetails detail={event.detail} people={people} files={entry.files}/>
                                    </div>
                                </li>)}</ol>
                            </section>
                        </div>
                        <aside className="card divide-y divide-subtle self-start lg:col-start-2 lg:row-start-2">
                            <div className="p-5">
                                <h2 className="mb-3 text-sm font-semibold text-primary">Beteiligte</h2>
                                <dl className="space-y-3">
                                    {isCorrection || isIncome ? <Field label={isIncome && !isCorrection ? "Gebucht von" : "Angelegt von"}>{creatorName ?? "—"}<span className="block text-xs text-muted">{formatDateTime(entry.createdAt, "medium")}</span></Field> : <Field label="Erste Unterschrift">{creatorName ?? "—"}<span className="block text-xs text-muted">{entry.role === "speaker" ? "Sprecher / Sprecherin" : "Finanzreferent / Finanzreferentin"}{entry.firstSignedAt ? ` · signiert ${formatDateTime(entry.firstSignedAt, "medium")}` : ""}</span></Field>}
                                    {!isCorrection && !isIncome && <Field label="Zweite Unterschrift">{secondSignerName ?? <span className="text-muted">Noch nicht zugewiesen</span>}{entry.secondSignedAt && <span className="block text-xs text-muted">signiert {formatDateTime(entry.secondSignedAt, "medium")}</span>}</Field>}
                                    {!isCorrection && !isIncome && <Field label="Bürokraft">{officeName ?? <span className="text-muted">Keine Bürokraft zugewiesen</span>}{entry.state === "posted" && <span className="block text-xs text-muted">{entry.officeDone ? "Erledigt" : "Noch zu erledigen"}</span>}</Field>}
                                </dl>
                            </div>
                            {entry.state==="posted"&&!isIncome&&<CashbookArchiveStatus embedded entryId={entry.id}/>}
                            <EntryDangerZone />
                        </aside>
                    </div>
                </EntryControls>
            </CashbookDraftProvider>
        </div>
    </div>;
}
