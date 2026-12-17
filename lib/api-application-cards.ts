// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { cardBudgetPlans, cards } from "@/lib/db/schema";
import { resolveApiCard } from "@/lib/api-access";
import { apiError, readApiJson, revalidateApiWrite } from "@/lib/api";
import { lockApplicationCard, LockGateError } from "@/lib/card-lock";
import { CardFrozenError } from "@/lib/card-freeze";
import { writeBudgetPlan } from "@/lib/card-budget-plan-db";
import { BudgetPlanError } from "@/lib/card-budget-plan";
import { MAX_AMOUNT_CENTS } from "@/lib/money";
import { limitArrayLength } from "@/lib/zod-limits";

export const lockCardSchema = z.object({ confirm: z.literal(true), expectedStatusId: z.number().int().positive().max(2147483647), acknowledgeUnsigned: z.literal(true).optional() }).strict();
export const budgetPlanWriteSchema = z.object({
  revision: z.number().int().min(0).max(2147483646),
  // Übergroße Arrays vor der Elementprüfung abweisen; ein Konto ist immer erforderlich
  // (fehlt es, gilt das Standardkonto des Boards bzw. bei Altboards das sichtbare Kartenkonto), null wäre stets ungültig.
  allocations: limitArrayLength(z.array(z.object({ accountId: z.number().int().positive().max(2147483647).optional(), amountCents: z.number().int().min(0).max(MAX_AMOUNT_CENTS), budgetTitle: z.string().min(1).max(200) }).strict()).max(100), 100),
  confirmAccountChange: z.literal(true).optional(),
  correction: z.object({reason:z.string().trim().min(1).max(4000),confirmation:z.literal("BESTÄTIGEN")}).strict().optional(),
}).strict();

export async function lockCardApi(req: Request, id: string) {
  const r = await resolveApiCard(req, id, true);
  if (r instanceof NextResponse) return r;
  const body = await readApiJson(req);
  if (!body.ok) return body.response;
  const parsed = lockCardSchema.safeParse(body.body);
  if (!parsed.success) return apiError(400, "Die dauerhafte Sperre muss ausdrücklich bestätigt werden; expectedStatusId ist erforderlich.");
  // Unwiderruflich: Zugangsdaten nach dem Body erneut prüfen; Person und Board prüft
  // lockApplicationCard zusätzlich unter Sperre.
  const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
  if (ctx instanceof NextResponse) return ctx;
  try {
    await lockApplicationCard(ctx.user, r.card.id, parsed.data.expectedStatusId, { acknowledgeUnsigned: parsed.data.acknowledgeUnsigned === true, expectedBoardId: r.board.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof LockGateError) return apiError(409, error.message);
    return apiError(409, "Sperren nicht möglich. Aktives Antragsboard, Schreibzugriff und aktuelle Sperrspalte prüfen.");
  }
}

export async function budgetPlanApi(req: Request, id: string) {
  const r = await resolveApiCard(req, id, req.method !== "GET");
  if (r instanceof NextResponse) return r;
  if (!r.board.isApplicationBoard || r.board.inventoryBoardId != null) return apiError(409, "Kein aktives Antragsboard.");
  if (req.method === "PATCH") {
    const body = await readApiJson(req);
    if (!body.ok) return body.response;
    const parsed = budgetPlanWriteSchema.safeParse(body.body);
    if (!parsed.success) return apiError(400, "Ungültige Einplanung; revision und vollständige allocations erforderlich.");
    const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
    if (ctx instanceof NextResponse) return ctx;
    try {
      await writeBudgetPlan(ctx.user, r.card.id, parsed.data.revision, parsed.data.allocations.map(row => ({ amount: (row.amountCents / 100).toFixed(2), budgetTitle: row.budgetTitle, ...(row.accountId!==undefined?{accountId:row.accountId}:{}) })), {confirmAccountChange:parsed.data.confirmAccountChange,correction:parsed.data.correction},{fromApi:true,expectedBoardId:r.board.id});
    } catch (error) {
      if (error instanceof CardFrozenError || error instanceof BudgetPlanError) return apiError(409, error.message);
      throw error;
    }
  }
  // Nur solange die Karte auf dem geprüften Board liegt (boardbeschränkte Freigaben).
  const [row] = await db.select({ plan: cardBudgetPlans }).from(cards).leftJoin(cardBudgetPlans, trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cards.id))).where(trashAnd(activeRows.cards, and(eq(cards.id, r.card.id), eq(cards.boardId, r.board.id))));
  if (!row) return apiError(404, "Karte nicht gefunden.");
  const plan = row.plan;
  return NextResponse.json({ revision: plan?.revision ?? 0, allocations: (plan?.allocations ?? []).map(row => ({ amountCents: row.amount, budgetTitle: row.budgetTitle, accountId:row.accountId??null })) });
}
