// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { QueueTiles } from "@/components/cashbook/QueueTiles";
import { invalidTitleEntryIds } from "@/lib/cashbook/title-check";
import { ClosedNotice } from "@/components/ui/ClosedNotice";
import { isAccountYearArchived } from "@/lib/archive-access";
import { BackLink } from "@/components/ui/BackLink";
import { HEADER_ACTIONS } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { CalendarCheck, FileChartColumn, Plus, Settings } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import Link from "next/link";
import { cashbookDocumentState } from "@/lib/cashbook/documents";
import { eq, desc } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookEntries } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { requireCashbook } from "@/lib/cashbook/access";
import { DraftsButton } from "@/components/cashbook/DraftsButton";
import { LedgerTable } from "@/components/cashbook/LedgerTable";
import { hasOpenCashbookFlag } from "@/lib/cashbook-types";
export default async function CashbookPage({ params }: {
    params: Promise<{
        id: string;
    }>;
}) { const user = await requireUser(); let access; try {
    access = await requireCashbook(user, Number((await params).id));
}
catch {
    return <p className="card p-5">Sie haben nicht die nötigen Rechte für dieses Kassenbuch.</p>;
} const { book, permission } = access; const entries = await db.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, eq(cashbookEntries.cashbookId, book.id))).orderBy(desc(cashbookEntries.createdAt)); const posted = entries.filter(e => e.state === "posted"); const sessionLabels=new Map<number,string>();for(const e of posted){const {meeting}=await cashbookDocumentState(e.id);if(meeting)sessionLabels.set(e.id,`${meeting.area} · ${meeting.title}${meeting.date?` · ${meeting.date.split("-").reverse().join(".")}`:""}`);} const officePosted = posted.filter(e => e.correctsId == null); const office = permission === "office"; const queues = office ? [{ title: "Noch zu erledigende Anweisungen", rows: officePosted.filter(e => !e.officeDone) }, { title: "Erledigte Anweisungen", rows: officePosted.filter(e => e.officeDone) }] : [{ title: "Zur Unterschrift vorgelegt", rows: entries.filter(e => e.state === "submitted" && e.secondSignerId !== user.id) }, { title: "Zur Unterschrift vorliegend", rows: entries.filter(e => e.state === "submitted" && e.secondSignerId === user.id) }, { title: "Anweisung erteilt", rows: officePosted.filter(e => !e.officeDone) }, { title: "Erledigte Anweisungen", rows: officePosted.filter(e => e.officeDone) }]; return <div className="mx-auto max-w-wide space-y-6"><ClosedNotice closedAt={book.closedAt} archived={await isAccountYearArchived(book.accountId, book.year)} what="Dieses Kassenbuch"/><div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"><div><BackLink href="/intern/kassenbuch">Kassenbücher</BackLink><h1 className="flex flex-wrap items-center gap-2.5 text-2xl font-bold text-primary">{book.name}<span className="inline-flex h-6 items-center rounded-md bg-neutral-50 px-2 text-xs font-medium tabular-nums text-neutral-700 ring-1 ring-inset ring-neutral-200">Kalenderjahr {book.year}</span></h1></div><div className={HEADER_ACTIONS}>{!office && <Link href={`/intern/kassenbuch/${book.id}/report`} className="btn-secondary"><Icon icon={FileChartColumn}/>Report erstellen</Link>}{["write", "manage"].includes(permission) && <Link href={`/intern/kassenbuch/${book.id}/buchungstage`} className="btn-secondary"><Icon icon={CalendarCheck}/>Offene Buchungstage eintragen</Link>}{!office && <DraftsButton drafts={entries.filter(e => e.state === "draft").map(e => ({ id:e.id, number:e.data.number, amount:e.data.amount, budgetTitle:e.data.budgetTitle }))}/>}{(permission === "manage" || user.role === "admin") && <Link href={`/intern/kassenbuch/${book.id}/einstellungen`} className="btn-secondary" aria-label="Einstellungen" title="Einstellungen"><Icon icon={Settings}/><span className="hidden xl:inline">Einstellungen</span></Link>}{["write", "manage"].includes(permission) && <Link href={`/intern/kassenbuch/${book.id}/neu`} className="btn-primary"><Icon icon={Plus}/>Buchung anlegen</Link>}</div></div><QueueTiles queues={queues.map(queue => ({ title: queue.title, rows: queue.rows.map(e => ({ id: e.id, bookingNumber: e.bookingNumber ?? null, number: e.data.number, amount: e.data.amount, budgetTitle: e.data.budgetTitle, flagged: hasOpenCashbookFlag(e), correctionOf: e.correctsId ? (entries.find(original => original.id === e.correctsId)?.bookingNumber ?? "") : null })) }))}/>{!office && <LedgerTable bookId={book.id} userId={user.id} invalidTitleIds={await invalidTitleEntryIds(book, posted)} rows={posted.map(e => ({ id: e.id, meeting:sessionLabels.get(e.id)??null, flaggedAt:e.flaggedAt?.toISOString() ?? null, flagResolvedAt:e.flagResolvedAt?.toISOString() ?? null, bookingNumber:e.bookingNumber, data: e.data, authorizedAt: e.authorizedAt?.toISOString() ?? null, bookingDate: e.bookingDate, correctsId: e.correctsId, correctsNumber:entries.find(original => original.id===e.correctsId)?.bookingNumber ?? null }))}/>}</div>; }
