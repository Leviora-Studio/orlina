// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireUser } from "@/lib/auth";
import { requireCashbook } from "@/lib/cashbook/access";
import { cashbookCandidates } from "@/lib/cashbook/projection";
import { buildCardNumber } from "@/lib/numbering";
import { BackLink } from "@/components/ui/BackLink";
import { CashbookDraftProvider } from "@/components/cashbook/DraftContext";
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { PaymentEditor } from "@/components/cashbook/PaymentEditor";
export default async function NewBooking({ params }: {
    params: Promise<{
        id: string;
    }>;
}) { const user = await requireUser(), { book } = await requireCashbook(user, Number((await params).id), "write"); return <div className="mx-auto max-w-6xl space-y-5"><div><BackLink href={`/intern/kassenbuch/${book.id}`}>{book.name}</BackLink><h1 className="text-2xl font-bold text-primary">Buchung anlegen</h1></div><CashbookDraftProvider><PaymentEditor budgetTitles={await getCashbookBudgetTitles(book)} bookId={book.id} entryId={null} revision={0} role={book.config.speakerId === user.id ? "speaker" : book.config.financeId === user.id ? "finance" : null} candidates={await cashbookCandidates(user, book)} previewNumber={buildCardNumber(book.config.numbering, book.nextNumber)} initial={{ cardId: null, business: false, number: "", receiptIds: [], amount: 0, budgetTitle: "", holder: "", iban: "", bank: "", purpose: "", place: "", date: "" }}/></CashbookDraftProvider></div>; }
