// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { financePlanItems, financeTemplateItems } from "@/lib/db/schema";
import { canCarryYearEndReserve, davonSumWithinLimit, effectivePlannedAmount } from "@/lib/finance-plan";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Kopiert die Positionen eines Finanz-Templates in den Haushaltsplan — in der
 * ÜBERGEBENEN Transaktion, damit Board-Anlage + Plan-Kopie atomar sind (sonst
 * bliebe bei Abbruch ein Finanzboard mit halbem Haushaltsplan zurück).
 *
 * Haushaltstitel werden mit Titelnummer, Bezeichnung, Art und wirksamem Ansatz
 * kopiert (Summe der davon-Beträge, sonst der eingetragene Ansatz). davon-
 * Positionen erhalten nur Bezeichnung und Betrag — als neue Positionen nie eine
 * eigene Titelnummer, auch wenn die Vorlage noch eine bisherige trägt. Ein
 * Restbetrag zum Jahresende eines Ausgaben-Titels wird mitkopiert.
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
    const children = items.filter((i) => i.parentId === top.id);
    const planned = effectivePlannedAmount(top, children);
    const [ins] = await tx
      .insert(financePlanItems)
      .values({
        financeBoardId,
        parentId: null,
        kind: top.kind,
        haushaltstitel: top.haushaltstitel,
        title: top.title,
        plannedAmount: davonSumWithinLimit(planned) ? planned : top.plannedAmount,
        position: top.position,
        // Restbetrag zum Jahresende nur an Ausgaben-Haushaltstiteln (DB-Check).
        yearEndReserve: canCarryYearEndReserve(top) ? top.yearEndReserve : null,
      })
      .returning();
    for (const k of children) {
      await tx.insert(financePlanItems).values({
        financeBoardId,
        parentId: ins.id,
        kind: top.kind,
        haushaltstitel: "",
        title: k.title,
        plannedAmount: k.plannedAmount,
        position: k.position,
      });
    }
  }
}
