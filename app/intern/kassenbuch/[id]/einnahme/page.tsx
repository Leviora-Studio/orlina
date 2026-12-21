// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireUser } from "@/lib/auth";
import { requireCashbook } from "@/lib/cashbook/access";
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { MAX_INCOME_DOCUMENTS } from "@/lib/cashbook/income";
import { BackLink } from "@/components/ui/BackLink";
import { IncomeEditor } from "@/components/cashbook/IncomeEditor";
export default async function NewIncome({ params }: { params: Promise<{ id: string }> }) {
    const user = await requireUser();
    let access;
    try { access = await requireCashbook(user, Number((await params).id), "write"); }
    catch { return <p className="card p-5">Sie haben nicht die nötigen Rechte, um in diesem Kassenbuch Einnahmen zu buchen.</p>; }
    const { book } = access;
    return <div className="mx-auto max-w-4xl space-y-5">
        <div><BackLink href={`/intern/kassenbuch/${book.id}`}>{book.name}</BackLink><h1 className="text-2xl font-bold text-primary">Einnahme buchen</h1></div>
        <IncomeEditor bookId={book.id} year={book.year} titles={await getCashbookBudgetTitles(book, "income")} maxDocuments={MAX_INCOME_DOCUMENTS}/>
    </div>;
}
