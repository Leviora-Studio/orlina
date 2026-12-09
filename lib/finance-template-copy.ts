// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { financePlanItems, financeTemplateItems } from "@/lib/db/schema";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Kopiert die Positionen eines Finanz-Templates in den Haushaltsplan — in der
 * ÜBERGEBENEN Transaktion, damit Board-Anlage + Plan-Kopie atomar sind (sonst
 * bliebe bei Abbruch ein Finanzboard mit halbem Haushaltsplan zurück).
 */
export async function copyFinanceTemplate(
  tx: Tx,
  templateId: number,
  financeBoardId: number,
): Promise<void> {
  const items = await tx
    .select()
    .from(financeTemplateItems)
    .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.templateId, templateId)))
    .orderBy(asc(financeTemplateItems.position));
  const tops = items.filter((i) => i.parentId == null);
  for (const top of tops) {
    const [ins] = await tx
      .insert(financePlanItems)
      .values({
        financeBoardId,
        parentId: null,
        kind: top.kind,
        haushaltstitel: top.haushaltstitel,
        title: top.title,
        plannedAmount: top.plannedAmount,
        position: top.position,
      })
      .returning();
    for (const k of items.filter((i) => i.parentId === top.id)) {
      await tx.insert(financePlanItems).values({
        financeBoardId,
        parentId: ins.id,
        kind: k.kind,
        haushaltstitel: k.haushaltstitel,
        title: k.title,
        plannedAmount: k.plannedAmount,
        position: k.position,
      });
    }
  }
}
