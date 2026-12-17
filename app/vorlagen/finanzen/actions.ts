// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { financeTemplates, financeTemplateItems } from "@/lib/db/schema";
import { requireTemplateManager } from "@/lib/auth";
import { isLiveTemplateManager } from "@/lib/authz";
import { parseEuroToCents } from "@/lib/money";
import { isDbId } from "@/lib/db-id";
import { sanitizeMultiLine, sanitizeSingleLine, stripControlChars } from "@/lib/text";
import { canCarryYearEndReserve, davonSum, davonSumWithinLimit, parseYearEndReserveInput } from "@/lib/finance-plan";

export type State = { error?: string; success?: string };

export async function createFinanceTemplateAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  const name = sanitizeSingleLine(formData.get("name"));
  if (!name) return { error: "Name erforderlich." };
  const description = sanitizeMultiLine(formData.get("description")).slice(0, 500);
  const res = await db.transaction(async (tx): Promise<{ id: number } | { error: string }> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const [t] = await tx
      .insert(financeTemplates)
      .values({ name: name.slice(0, 120), description: description || null })
      .returning({ id: financeTemplates.id });
    return { id: t.id };
  });
  if ("error" in res) return res;
  redirect(`/vorlagen/finanzen/${res.id}`);
}

export async function renameFinanceTemplateAction(
  id: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  if (!isDbId(id)) return { error: "Vorlage nicht gefunden." };
  const name = sanitizeSingleLine(formData.get("name"));
  if (!name) return { error: "Name erforderlich." };
  const description = sanitizeMultiLine(formData.get("description")).slice(0, 500);
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const updated = await tx
      .update(financeTemplates)
      .set({ name: name.slice(0, 120), description: description || null })
      .where(trashAnd(activeRows.financeTemplates, eq(financeTemplates.id, id)))
      .returning({ id: financeTemplates.id });
    if (!updated.length) return { error: "Vorlage nicht gefunden." };
    return { success: "Gespeichert." };
  });
  if (res.error) return res;
  revalidatePath(`/vorlagen/finanzen/${id}`);
  return res;
}

export async function deleteFinanceTemplateAction(id: number, confirmation?: unknown,entityName?:unknown): Promise<{ error?: string } | void> {
  const user=await requireTemplateManager();
  try { await moveToTrash(user, "finance_template", id, confirmation,{entityName}); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/vorlagen/finanzen"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

/** Finanz-Template inkl. Haushaltsplan-Positionen duplizieren (Name „… - copy"). */
export async function duplicateFinanceTemplateAction(id: number): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(id)) return;
  const newId = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return undefined;
    const [orig] = await tx
      .select()
      .from(financeTemplates)
      .where(trashAnd(activeRows.financeTemplates, eq(financeTemplates.id, id)))
      .for("share");
    if (!orig) return undefined;

    const items = await tx
      .select()
      .from(financeTemplateItems)
      .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.templateId, id)))
      .orderBy(asc(financeTemplateItems.position));

    const [t] = await tx
      .insert(financeTemplates)
      .values({
        name: `${orig.name} - copy`.slice(0, 120),
        description: orig.description,
      })
      .returning({ id: financeTemplates.id });

    // Erst die Haushaltstitel (parentId=null) anlegen und alte→neue ID merken,
    // dann die davon-Positionen mit umgehängter parentId. Duplizieren ist eine
    // 1:1-Kopie; bisherige Titelnummern an davon-Positionen bleiben erhalten.
    const idMap = new Map<number, number>();
    for (const it of items.filter((i) => i.parentId === null)) {
      const [ins] = await tx
        .insert(financeTemplateItems)
        .values({
          templateId: t.id,
          parentId: null,
          kind: it.kind,
          haushaltstitel: it.haushaltstitel,
          title: it.title,
          plannedAmount: it.plannedAmount,
          position: it.position,
          yearEndReserve: it.yearEndReserve,
        })
        .returning({ id: financeTemplateItems.id });
      idMap.set(it.id, ins.id);
    }
    for (const it of items.filter((i) => i.parentId !== null)) {
      const newParent =
        it.parentId !== null ? idMap.get(it.parentId) ?? null : null;
      await tx.insert(financeTemplateItems).values({
        templateId: t.id,
        parentId: newParent,
        kind: it.kind,
        haushaltstitel: it.haushaltstitel,
        title: it.title,
        plannedAmount: it.plannedAmount,
        position: it.position,
      });
    }
    return t.id;
  });
  revalidatePath("/vorlagen/finanzen");
  if (newId) redirect(`/vorlagen/finanzen/${newId}`);
}

export async function addFinanceTemplateItemAction(
  templateId: number,
  parentId: number | null,
  kind: "income" | "expense" = "expense",
): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId) || (parentId != null && !isDbId(parentId))) return;
  const saved = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    const [template] = await tx.select({ id: financeTemplates.id }).from(financeTemplates).where(trashAnd(activeRows.financeTemplates, eq(financeTemplates.id, templateId))).for("update");
    if (!template) return false;
    let effectiveKind: "income" | "expense" = kind === "income" ? "income" : "expense";
    // Haushaltstitel muss zu DIESEM Template gehören (kein templateübergreifendes
    // parentId über manipuliertes FormData) und selbst ein Titel sein (eine Ebene);
    // davon-Positionen erben die Art und erhalten keine eigene Titelnummer.
    if (parentId) {
      const [p] = await tx
        .select({
          t: financeTemplateItems.templateId,
          kind: financeTemplateItems.kind,
          parentId: financeTemplateItems.parentId,
        })
        .from(financeTemplateItems)
        .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.id, parentId)))
        .for("share");
      if (!p || p.t !== templateId || p.parentId != null) return false;
      effectiveKind = p.kind;
    }
    const [row] = await tx
      .select({ m: max(financeTemplateItems.position) })
      .from(financeTemplateItems)
      .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.templateId, templateId)));
    await tx.insert(financeTemplateItems).values({
      templateId,
      parentId: parentId ?? null,
      kind: effectiveKind,
      position: (row?.m ?? -1) + 1,
    });
    return true;
  });
  if (saved) revalidatePath(`/vorlagen/finanzen/${templateId}`);
}

async function templateOfItem(itemId: number): Promise<number | null> {
  if (!isDbId(itemId)) return null;
  const [it] = await db
    .select({ t: financeTemplateItems.templateId })
    .from(financeTemplateItems)
    .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.id, itemId)))
    .limit(1);
  return it?.t ?? null;
}

type TemplateTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Summe der davon-Beträge eines Vorlagen-Haushaltstitels. */
async function templateDavonSum(tx: TemplateTx, titleId: number): Promise<number | null> {
  const children = await tx
    .select({ plannedAmount: financeTemplateItems.plannedAmount })
    .from(financeTemplateItems)
    .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.parentId, titleId)));
  return davonSum(children);
}

/** Wie im Haushaltsplan: Ansatz des Titels = Summe der davon-Beträge (sofern vorhanden). */
async function syncTemplateTitleAmount(tx: TemplateTx, titleId: number): Promise<string | null> {
  const sum = await templateDavonSum(tx, titleId);
  if (sum == null) return null;
  if (!davonSumWithinLimit(sum)) return "Die Summe der davon-Positionen ist zu groß (max. 20.000.000,00 €).";
  await tx.update(financeTemplateItems).set({ plannedAmount: sum }).where(eq(financeTemplateItems.id, titleId));
  return null;
}

class TemplateItemError extends Error {}

export async function editFinanceTemplateItemAction(
  itemId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  const tId = await templateOfItem(itemId);
  if (!tId) return { error: "Position nicht gefunden." };
  const title = stripControlChars(formData.get("title")).slice(0, 200);
  const rawAmount = String(formData.get("plannedAmount") ?? "").trim();
  const parsedAmount = parseEuroToCents(rawAmount);
  const invalidAmount = rawAmount !== "" && parsedAmount === null;
  try {
    await db.transaction(async (tx) => {
      if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
        throw new TemplateItemError("Fehlende Berechtigung.");
      }
      const [item] = await tx
        .select({ id: financeTemplateItems.id, parentId: financeTemplateItems.parentId })
        .from(financeTemplateItems)
        .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.id, itemId)))
        .limit(1);
      if (!item) throw new TemplateItemError("Position nicht gefunden.");
      const titleId = item.parentId ?? item.id;
      await tx.select({ id: financeTemplateItems.id }).from(financeTemplateItems).where(eq(financeTemplateItems.id, titleId)).for("update");
      if (item.parentId != null) {
        // davon-Position: keine eigene Titelnummer; eine bisherige bleibt unverändert.
        if (invalidAmount) throw new TemplateItemError("Betrag ungültig oder zu groß (max. 20.000.000,00 €).");
        await tx.update(financeTemplateItems).set({ title, plannedAmount: parsedAmount }).where(eq(financeTemplateItems.id, itemId));
        const error = await syncTemplateTitleAmount(tx, titleId);
        if (error) throw new TemplateItemError(error);
        return;
      }
      const haushaltstitel = stripControlChars(formData.get("haushaltstitel")).slice(0, 60);
      const sum = await templateDavonSum(tx, item.id);
      if (sum != null) {
        if (!davonSumWithinLimit(sum)) throw new TemplateItemError("Die Summe der davon-Positionen ist zu groß (max. 20.000.000,00 €).");
        await tx.update(financeTemplateItems).set({ haushaltstitel, title, plannedAmount: sum }).where(eq(financeTemplateItems.id, itemId));
        return;
      }
      if (invalidAmount) throw new TemplateItemError("Betrag ungültig oder zu groß (max. 20.000.000,00 €).");
      await tx.update(financeTemplateItems).set({ haushaltstitel, title, plannedAmount: parsedAmount }).where(eq(financeTemplateItems.id, itemId));
    });
  } catch (error) {
    if (error instanceof TemplateItemError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/vorlagen/finanzen/${tId}`);
  return { success: "Gespeichert." };
}

export async function deleteFinanceTemplateItemAction(
  itemId: number,
): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(itemId)) return;
  const tId = await templateOfItem(itemId);
  if (!tId) return;
  const deleted = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    const [item] = await tx
      .select({ parentId: financeTemplateItems.parentId })
      .from(financeTemplateItems)
      .where(trashAnd(activeRows.financeTemplateItems, eq(financeTemplateItems.id, itemId)))
      .limit(1);
    if (!item) return false;
    if (item.parentId != null) await tx.select({ id: financeTemplateItems.id }).from(financeTemplateItems).where(eq(financeTemplateItems.id, item.parentId)).for("update");
    await tx.delete(financeTemplateItems).where(eq(financeTemplateItems.id, itemId));
    if (item.parentId != null) await syncTemplateTitleAmount(tx, item.parentId);
    return true;
  });
  if (deleted) revalidatePath(`/vorlagen/finanzen/${tId}`);
}

/** Restbetrag zum Jahresende eines Vorlagen-Haushaltstitels festlegen (wie im Haushaltsplan). */
export async function saveTemplateYearEndReserveAction(
  templateId: number,
  previousItemId: number | null,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return { error: "Vorlage nicht gefunden." };
  const input = parseYearEndReserveInput(formData, previousItemId);
  if ("error" in input) return { error: input.error };
  const { itemId, amount, previous } = input;
  try {
    await db.transaction(async (tx) => {
      if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
        throw new TemplateItemError("Fehlende Berechtigung.");
      }
      const ids = [...new Set([itemId, previous].filter((v): v is number => v != null))].sort((a, b) => a - b);
      const rows = await tx
        .select({ id: financeTemplateItems.id, templateId: financeTemplateItems.templateId, parentId: financeTemplateItems.parentId, kind: financeTemplateItems.kind, reserve: financeTemplateItems.yearEndReserve })
        .from(financeTemplateItems)
        .where(trashAnd(activeRows.financeTemplateItems, inArray(financeTemplateItems.id, ids)))
        .orderBy(financeTemplateItems.id)
        .for("update");
      const target = rows.find((r) => r.id === itemId);
      if (!target || target.templateId !== templateId || !canCarryYearEndReserve(target)) throw new TemplateItemError("Bitte einen Ausgaben-Haushaltstitel auswählen.");
      if (target.id !== previous && target.reserve != null) throw new TemplateItemError("Für diesen Haushaltstitel ist bereits ein Restbetrag festgelegt.");
      await tx.update(financeTemplateItems).set({ yearEndReserve: amount }).where(eq(financeTemplateItems.id, target.id));
      const old = previous != null && previous !== target.id ? rows.find((r) => r.id === previous) : undefined;
      if (old && old.templateId === templateId) await tx.update(financeTemplateItems).set({ yearEndReserve: null }).where(eq(financeTemplateItems.id, old.id));
    });
  } catch (error) {
    if (error instanceof TemplateItemError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/vorlagen/finanzen/${templateId}`);
  return { success: "Gespeichert." };
}

/** Restbetrag zum Jahresende eines Vorlagen-Haushaltstitels entfernen. */
export async function removeTemplateYearEndReserveAction(templateId: number, itemId: number): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId) || !isDbId(itemId)) return;
  const saved = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    await tx
      .update(financeTemplateItems)
      .set({ yearEndReserve: null })
      .where(and(activeRows.financeTemplateItems, eq(financeTemplateItems.id, itemId), eq(financeTemplateItems.templateId, templateId)));
    return true;
  });
  if (saved) revalidatePath(`/vorlagen/finanzen/${templateId}`);
}
