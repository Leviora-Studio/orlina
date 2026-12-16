// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { CardFrozenError } from "@/lib/card-freeze";
import { BudgetPlanError } from "@/lib/card-budget-plan";
import { writeBudgetPlan, type BudgetPlanWriteOptions } from "@/lib/card-budget-plan-db";
import { budgetPlanWarnings, type BudgetPlanWarning } from "@/lib/budget-plan-warnings";

/** Reine Prüfung vor dem Speichern (Überplanung/Überbuchung); blockiert nie. */
export async function checkBudgetPlanAction(cardId: number, input: unknown, options: { explicitItems?: boolean } = {}): Promise<{ warnings: BudgetPlanWarning[] }> {
  const user = await requireUser();
  // Advisory only (the writer stays authoritative); bounded so the thresholds cannot be probed in bulk.
  if (!rateLimit(`budget-plan-check:${user.id}`, 20, 60_000) || !rateLimit(`budget-plan-check-hour:${user.id}`, 200, 3_600_000)) return { warnings: [] };
  try { return { warnings: await budgetPlanWarnings(user, cardId, input, options) }; }
  catch { return { warnings: [] }; }
}

export async function saveBudgetPlanAction(cardId: number, revision: number, input: unknown, options:BudgetPlanWriteOptions = {}) {
  const user = await requireUser();
  try {
    const nextRevision = await writeBudgetPlan(user, cardId, revision, input, options);
    revalidatePath(`/intern/card/${cardId}`);
    revalidatePath("/intern/sitzungen", "layout");
    revalidatePath("/finanzen", "layout");
    return { revision: nextRevision };
  } catch (error) {
    return { error: (error instanceof BudgetPlanError || error instanceof CardFrozenError) ? error.message : "Einplanung konnte nicht gespeichert werden." };
  }
}
