// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { PlanTitleCard } from "@/components/finance/PlanTitleCard";
import { SubmitButton } from "@/components/SubmitButton";
import type { financePlanItems } from "@/lib/db/schema";
import { addPlanItemAction, editPlanItemAction, deletePlanItemAction, removeYearEndReserveAction, saveYearEndReserveAction } from "@/app/finanzen/actions";
import { YearEndReserveEditor } from "@/components/finance/YearEndReserveEditor";
import { reserveTitles } from "@/lib/finance-plan";

export function FinancePlanEditor({ fbId, items }: { fbId: number; items: (typeof financePlanItems.$inferSelect)[] }) {
  const tops = items.filter(item => item.parentId == null);
  const childrenOf = (id: number) => items.filter(item => item.parentId === id);

  return <div className="space-y-6">
    <p className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
      Änderungen werden automatisch gespeichert. Der Speicherstatus wird an jeder Position angezeigt. Ein Haushaltstitel
      besteht aus Titelnummer, Bezeichnung und Ansatz; „davon“-Positionen gliedern ihn ohne eigene Titelnummer. Sobald
      eine davon-Position einen Betrag hat, ist der Ansatz die Summe der davon-Beträge.
    </p>
    {(["income", "expense"] as const).map(kind => <section key={kind} className="space-y-3">
      <h2 className="text-base font-semibold text-primary">{kind === "income" ? "Einnahmen" : "Ausgaben"}</h2>
      {tops.filter(top => top.kind === kind).map(top => (
        <PlanTitleCard
          key={top.id}
          title={top}
          davon={childrenOf(top.id)}
          editAction={id => editPlanItemAction.bind(null, id)}
          deleteAction={id => deletePlanItemAction.bind(null, id)}
          addDavonAction={addPlanItemAction.bind(null, fbId, top.id, top.kind)}
        />
      ))}
      <form action={addPlanItemAction.bind(null, fbId, null, kind)}>
        <SubmitButton className="btn-secondary">+ Haushaltstitel ({kind === "income" ? "Einnahme" : "Ausgabe"})</SubmitButton>
      </form>
    </section>)}
    <YearEndReserveEditor
      titles={reserveTitles(tops, childrenOf)}
      saveAction={saveYearEndReserveAction.bind(null, fbId)}
      removeAction={removeYearEndReserveAction.bind(null, fbId)}
    />
  </div>;
}
