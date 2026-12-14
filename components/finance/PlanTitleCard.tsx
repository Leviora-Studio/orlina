// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { PlanItemRow } from "@/components/finance/PlanItemRow";
import { SubmitButton } from "@/components/SubmitButton";
import { centsToInput, formatCents } from "@/lib/money";
import { davonSum } from "@/lib/finance-plan";

type State = { error?: string; success?: string };
type Item = { id: number; haushaltstitel: string; title: string; plannedAmount: number | null };

/**
 * Ein Haushaltstitel im Editor (Haushaltsplan und Finanz-Vorlage) mit seinen
 * „davon“-Positionen. Sobald eine davon-Position einen Betrag hat, ist der
 * Ansatz des Titels die Summe dieser Beträge und wird nur angezeigt.
 */
export function PlanTitleCard({
  title,
  davon,
  editAction,
  deleteAction,
  addDavonAction,
}: {
  title: Item;
  davon: Item[];
  editAction: (id: number) => (prev: State, formData: FormData) => Promise<State>;
  deleteAction: (id: number) => () => Promise<void>;
  addDavonAction: () => Promise<void>;
}) {
  const sum = davonSum(davon);
  return (
    <div className="space-y-3 rounded-xl border border-subtle bg-surface p-3 shadow-xs sm:p-4">
      <PlanItemRow
        item={{ id: title.id, haushaltstitel: title.haushaltstitel, title: title.title, plannedAmount: centsToInput(title.plannedAmount) }}
        sumAmount={sum == null ? null : formatCents(sum)}
        editAction={editAction(title.id)}
        deleteAction={deleteAction(title.id)}
      />
      {davon.map((k) => (
        <PlanItemRow
          key={k.id}
          variant="davon"
          item={{ id: k.id, haushaltstitel: k.haushaltstitel, title: k.title, plannedAmount: centsToInput(k.plannedAmount) }}
          editAction={editAction(k.id)}
          deleteAction={deleteAction(k.id)}
        />
      ))}
      <form action={addDavonAction} className="ml-4 sm:ml-6">
        <SubmitButton className="btn-ghost">+ davon-Position</SubmitButton>
      </form>
    </div>
  );
}
