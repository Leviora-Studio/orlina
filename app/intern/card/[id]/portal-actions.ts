// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
// Interne Aktionen für Anträge aus dem Antragsportal (docs/ANTRAGSPORTAL_PLAN.md).
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { fillApprovedAmounts, generateDecision, markAmendmentSeen, ReviewError, setApprovedAmount } from "@/lib/application-portal/review";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE } from "@/lib/reports/limits";

const fail = (error: unknown, fallback: string) => ({ error: error instanceof ReviewError ? error.message : fallback });

export async function setApprovedAmountAction(cardId: number, itemId: number, cents: number | null) {
  const user = await requireUser();
  try { const totals = await setApprovedAmount(user, cardId, itemId, cents); revalidatePath(`/intern/card/${cardId}`); return { totals }; }
  catch (error) { return fail(error, "Der Betrag konnte nicht gespeichert werden."); }
}

export async function fillApprovedAmountsAction(cardId: number, overwrite: boolean) {
  const user = await requireUser();
  try { const result = await fillApprovedAmounts(user, cardId, overwrite); revalidatePath(`/intern/card/${cardId}`); return result; }
  catch (error) { return fail(error, "Die Beträge konnten nicht übernommen werden."); }
}

export async function generateDecisionAction(cardId: number, decision: "approved" | "rejected", replace: boolean) {
  const user = await requireUser();
  // Jeder Bescheid ist ein Chromium-Render: wie andere Exporte je Person begrenzt.
  if (!allowReport(user.id)) return { error: REPORT_RATE_LIMIT_MESSAGE };
  try { await generateDecision(user, cardId, decision, replace); revalidatePath(`/intern/card/${cardId}`); return {}; }
  catch (error) { return fail(error, "Der Bescheid konnte nicht erzeugt werden."); }
}

export async function markAmendmentSeenAction(cardId: number) {
  const user = await requireUser();
  try { await markAmendmentSeen(user, cardId); revalidatePath(`/intern/card/${cardId}`); revalidatePath("/intern/board", "layout"); return {}; }
  catch (error) { return fail(error, "Konnte nicht gespeichert werden."); }
}
