// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { BackLink } from "@/components/ui/BackLink";
import { and, asc, eq, isNull } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { cashbookEntries } from "@/lib/db/schema";
import { requireCashbook } from "@/lib/cashbook/access";
import { activeRows } from "@/lib/trash-visibility";
import { BookingDates } from "@/components/cashbook/BookingDates";

export default async function BookingDatesPage({ params }: { params: Promise<{ id: string }> }) {
  const { book } = await requireCashbook(await requireUser(), Number((await params).id), "write");
  const rows = await db.select().from(cashbookEntries).where(and(activeRows.cashbookEntries, eq(cashbookEntries.cashbookId, book.id), eq(cashbookEntries.state, "posted"), isNull(cashbookEntries.bookingDate))).orderBy(asc(cashbookEntries.authorizedAt), asc(cashbookEntries.id));
  return <div className="mx-auto max-w-7xl space-y-6"><BackLink href={`/intern/kassenbuch/${book.id}`}>{book.name}</BackLink><header><p className="text-sm font-medium text-brand-700">Kassenbuch vervollständigen</p><h1 className="mt-2 text-2xl font-bold">Offene Buchungstage</h1><p className="mt-3 max-w-3xl text-sm text-slate-600">Hier stehen ausschließlich verbindliche Buchungen ohne Buchungstag. Zulässig sind Buchungstage vom 01.01.{book.year} bis 31.12.{book.year}, auch bei späterer Erfassung. Ein gespeichertes Datum ist unveränderlich. Danach werden Buchungsbeleg und gegebenenfalls Nextcloud-Archivierung vorbereitet.</p></header><BookingDates year={book.year} rows={rows.map(e => ({ id: e.id, revision: e.revision, number: e.bookingNumber!, holder: e.data.holder, amount: e.data.amount, title: e.data.budgetTitle }))}/></div>;
}
