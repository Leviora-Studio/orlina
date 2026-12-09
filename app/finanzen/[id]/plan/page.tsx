// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { BackLink } from "@/components/ui/BackLink";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { financePlanItems } from "@/lib/db/schema";
import { requireFinanceWrite } from "@/lib/finance";
import { FinancePlanConfirmation } from "@/components/finance/FinancePlanConfirmation";
import { FinancePlanEditor } from "@/components/finance/FinancePlanEditor";

export default async function FinancePlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { fb } = await requireFinanceWrite(Number((await params).id));
  const items = await db.select().from(financePlanItems).where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, fb.id))).orderBy(asc(financePlanItems.position));
  return <div className="space-y-5">
    <BackLink href={`/finanzen/${fb.id}`}>{fb.name}</BackLink>
    <h1 className="text-2xl font-bold text-primary">Haushaltsplan bearbeiten</h1>
    <FinancePlanConfirmation boardId={fb.id}><FinancePlanEditor fbId={fb.id} items={items} /></FinancePlanConfirmation>
  </div>;
}
