// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { notFound } from "next/navigation";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { financeTemplates, financeTemplateItems } from "@/lib/db/schema";
import { requireTemplateManager } from "@/lib/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { RenameFinanceTemplateForm } from "@/components/admin/RenameFinanceTemplateForm";
import { PlanTitleCard } from "@/components/finance/PlanTitleCard";
import { YearEndReserveEditor } from "@/components/finance/YearEndReserveEditor";
import { reserveTitles } from "@/lib/finance-plan";
import {
  addFinanceTemplateItemAction,
  deleteFinanceTemplateItemAction,
  editFinanceTemplateItemAction,
  removeTemplateYearEndReserveAction,
  saveTemplateYearEndReserveAction,
} from "../actions";

export default async function FinanceTemplateDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireTemplateManager();
  const { id } = await params;
  const tId = Number(id);
  const [tpl] = await db
    .select()
    .from(financeTemplates)
    .where(trashAnd(activeRows.financeTemplates, eq(financeTemplates.id, tId)))
    .limit(1);
  if (!tpl) notFound();

  const items = await db
    .select()
    .from(financeTemplateItems)
    .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.templateId, tId)))
    .orderBy(asc(financeTemplateItems.position));
  const tops = items.filter((i) => i.parentId == null);
  const childrenOf = (pid: number) => items.filter((i) => i.parentId === pid);

  return (
    <div className="max-w-4xl space-y-6">
      <BackLink href="/vorlagen/finanzen">Zurück zu Finanz-Templates</BackLink>
      <h2 className="text-xl font-semibold text-primary">Finanz-Template: {tpl.name}</h2>

      <section className="card p-5">
        <h2 className="mb-3 text-lg font-semibold text-primary">Name</h2>
        <RenameFinanceTemplateForm
          id={tId}
          name={tpl.name}
          description={tpl.description}
        />
      </section>

      <section className="card space-y-4 p-5">
        <h2 className="text-lg font-semibold text-primary">Haushaltsplan-Vorlage</h2>
        <p className="text-sm text-secondary">
          Getrennt nach Einnahmen und Ausgaben: Haushaltstitel mit Titelnummer, Bezeichnung und Ansatz,
          gegliedert durch „davon“-Positionen ohne eigene Titelnummer. Haben davon-Positionen Beträge, ist
          der Ansatz deren Summe. Die Vorlage wird beim Anlegen einer Finanzübersicht in deren
          Haushaltsplan kopiert.
        </p>

        {(["income", "expense"] as const).map((kind) => (
          <div key={kind} className="space-y-3">
            <h3 className={`text-sm font-semibold ${kind === "income" ? "text-success-700" : "text-primary"}`}>
              {kind === "income" ? "Einnahmen" : "Ausgaben"}
            </h3>
            {tops.filter((t) => t.kind === kind).map((top) => (
              <PlanTitleCard
                key={top.id}
                title={top}
                davon={childrenOf(top.id)}
                editAction={(itemId) => editFinanceTemplateItemAction.bind(null, itemId)}
                deleteAction={(itemId) => deleteFinanceTemplateItemAction.bind(null, itemId)}
                addDavonAction={addFinanceTemplateItemAction.bind(null, tId, top.id, top.kind)}
              />
            ))}
            <form action={addFinanceTemplateItemAction.bind(null, tId, null, kind)}>
              <SubmitButton className="btn-secondary">
                + Haushaltstitel ({kind === "income" ? "Einnahme" : "Ausgabe"})
              </SubmitButton>
            </form>
          </div>
        ))}

        <YearEndReserveEditor
          titles={reserveTitles(tops, childrenOf)}
          saveAction={saveTemplateYearEndReserveAction.bind(null, tId)}
          removeAction={removeTemplateYearEndReserveAction.bind(null, tId)}
        />
      </section>
    </div>
  );
}
