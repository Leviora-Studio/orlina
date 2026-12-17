// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { boardTemplates, boardTemplateStatuses } from "@/lib/db/schema";
import { requireTemplateManager } from "@/lib/auth";
import { normalizeOrderIds } from "@/lib/board-order";
import { isDbId } from "@/lib/db-id";
import { sanitizeMultiLine, sanitizeSingleLine } from "@/lib/text";

export type State = { error?: string; success?: string };

const nameSchema = z.object({
  name: z.string().min(1, "Name erforderlich.").max(120),
  description: z.string().max(300).optional(),
});

/** Namen/Beschreibungen ohne NUL und Steuerzeichen (PostgreSQL, PDF). */
function templateNameInput(formData: FormData) {
  return { name: sanitizeSingleLine(formData.get("name")), description: sanitizeMultiLine(formData.get("description")) || undefined };
}

function rev(templateId: number) {
  revalidatePath("/vorlagen/boards");
  revalidatePath(`/vorlagen/boards/${templateId}`);
}

export async function createTemplateAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireTemplateManager();
  const parsed = nameSchema.safeParse(templateNameInput(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const exists = await db
    .select({ id: boardTemplates.id })
    .from(boardTemplates)
    .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.name, parsed.data.name)))
    .limit(1);
  if (exists.length) return { error: "Template-Name bereits vergeben." };

  const [tpl] = await db
    .insert(boardTemplates)
    .values({ name: parsed.data.name, description: parsed.data.description ?? null })
    .returning();
  redirect(`/vorlagen/boards/${tpl.id}`);
}

export async function renameTemplateAction(
  templateId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireTemplateManager();
  if (!isDbId(templateId)) return { error: "Ungültig." };
  const parsed = nameSchema.safeParse(templateNameInput(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const clash = await db
    .select({ id: boardTemplates.id })
    .from(boardTemplates)
    .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.name, parsed.data.name)))
    .limit(1);
  if (clash[0] && clash[0].id !== templateId) {
    return { error: "Template-Name bereits vergeben." };
  }
  await db
    .update(boardTemplates)
    .set({ name: parsed.data.name, description: parsed.data.description ?? null })
    .where(eq(boardTemplates.id, templateId));
  rev(templateId);
  return { success: "Gespeichert." };
}

export async function deleteTemplateAction(templateId: number, confirmation?: unknown,entityName?:unknown): Promise<{ error?: string } | void> {
  const user=await requireTemplateManager();
  try { await moveToTrash(user, "board_template", templateId, confirmation,{entityName}); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/vorlagen/boards"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

export async function addTemplateStatusAction(
  templateId: number,
  formData: FormData,
): Promise<void> {
  await requireTemplateManager();
  if (!isDbId(templateId)) return;
  // Gleiche Grenze wie Board-Spalten (120 Zeichen).
  const name = sanitizeSingleLine(formData.get("name")).trim().slice(0, 120);
  if (!name) return;
  const [template] = await db.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId)));
  if (!template) return;
  const [row] = await db
    .select({ m: max(boardTemplateStatuses.position) })
    .from(boardTemplateStatuses)
    .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
  await db
    .insert(boardTemplateStatuses)
    .values({ templateId, name, position: (row?.m ?? -1) + 1 });
  rev(templateId);
}

export async function renameTemplateStatusAction(
  templateId: number,
  statusId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireTemplateManager();
  if (!isDbId(templateId) || !isDbId(statusId)) return { error: "Ungültig." };
  const name = sanitizeSingleLine(formData.get("name")).trim().slice(0, 120);
  if (!name) return { error: "Name erforderlich." };
  await db
    .update(boardTemplateStatuses)
    .set({ name })
    .where(
      and(
        eq(boardTemplateStatuses.id, statusId),
        eq(boardTemplateStatuses.templateId, templateId),
      ),
    );
  rev(templateId);
  return { success: "Gespeichert." };
}

/** Komplette neue Reihenfolge der Spalten setzen (Drag&Drop). */
export async function reorderTemplateStatusesAction(
  templateId: number,
  orderedIds: number[],
): Promise<void> {
  await requireTemplateManager();
  if (!isDbId(templateId)) return;
  const rows = await db
    .select({ id: boardTemplateStatuses.id })
    .from(boardTemplateStatuses)
    .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
  const valid = new Set(rows.map((r) => r.id));
  // Eindeutige, zur Vorlage gehörende IDs; fehlende Spalten hinten anhängen.
  const ordered = normalizeOrderIds(orderedIds).filter((id) => valid.has(id));
  const placed = new Set(ordered);
  for (const r of rows) if (!placed.has(r.id)) ordered.push(r.id);
  await db.transaction(async (tx) => {
    for (let i = 0; i < ordered.length; i++) {
      await tx
        .update(boardTemplateStatuses)
        .set({ position: i })
        .where(
          and(
            eq(boardTemplateStatuses.id, ordered[i]),
            eq(boardTemplateStatuses.templateId, templateId),
          ),
        );
    }
  });
  rev(templateId);
}

export async function deleteTemplateStatusAction(
  templateId: number,
  statusId: number,
): Promise<void> {
  await requireTemplateManager();
  if (!isDbId(templateId) || !isDbId(statusId)) return;
  await db
    .delete(boardTemplateStatuses)
    .where(
      and(
        eq(boardTemplateStatuses.id, statusId),
        eq(boardTemplateStatuses.templateId, templateId),
      ),
    );
  rev(templateId);
}

/** Template inkl. Spalten duplizieren (Name „… - copy", bei Bedarf nummeriert). */
export async function duplicateTemplateAction(templateId: number): Promise<void> {
  await requireTemplateManager();
  if (!isDbId(templateId)) return;
  const [orig] = await db
    .select()
    .from(boardTemplates)
    .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId)))
    .limit(1);
  if (!orig) return;

  // Eindeutigen Namen finden (boardTemplates.name ist UNIQUE).
  const existing = new Set(
    (await db.select({ name: boardTemplates.name }).from(boardTemplates).where(activeRows.boardTemplates)).map(
      (r) => r.name,
    ),
  );
  let name = `${orig.name} - copy`;
  for (let i = 2; existing.has(name); i++) name = `${orig.name} - copy ${i}`;

  const cols = await db
    .select()
    .from(boardTemplateStatuses)
    .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)))
    .orderBy(asc(boardTemplateStatuses.position));

  let newId: number | undefined;
  await db.transaction(async (tx) => {
    const [tpl] = await tx
      .insert(boardTemplates)
      .values({ name: name.slice(0, 120), description: orig.description })
      .returning({ id: boardTemplates.id });
    newId = tpl.id;
    if (cols.length) {
      await tx.insert(boardTemplateStatuses).values(
        cols.map((c) => ({
          templateId: tpl.id,
          name: c.name,
          position: c.position,
          isArchiveTrigger: c.isArchiveTrigger,
          isLockColumn: c.isLockColumn,
          isReceiptTrigger: c.isReceiptTrigger,
          allowsAmendment: c.allowsAmendment,
          role: c.role,
        })),
      );
    }
  });
  revalidatePath("/vorlagen/boards");
  if (newId) redirect(`/vorlagen/boards/${newId}`);
}

/**
 * Spaltenrollen einer Vorlage für Antragsboards (Migration 0121). Sie werden beim
 * Erstellen eines Antragsboards vorbelegt und dort noch einmal bestätigt.
 */
export async function saveTemplateRolesAction(templateId: number, _previous: { error?: string; success?: string }, form: FormData): Promise<{ error?: string; success?: string }> {
  await requireTemplateManager();
  if (!isDbId(templateId)) return { error: "Ungültig." };
  const columns = await db.select({ id: boardTemplateStatuses.id }).from(boardTemplateStatuses)
    .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
  const known = new Set(columns.map((column) => column.id));
  const pick = (key: string) => { const value = Number(form.get(key)); return known.has(value) ? value : null; };
  const list = (key: string) => [...new Set(form.getAll(key).map(Number))].filter((id) => known.has(id));
  const roles = { rejected: pick("rejected"), withdrawn: pick("withdrawn"), expired: pick("expired"), completed: pick("completed"), receipt_target: pick("receipt_target"), resubmit: pick("resubmit") };
  const singles = Object.values(roles).filter((id): id is number => id != null);
  if (new Set(singles).size !== singles.length) return { error: "Jede Spalte kann höchstens eine dieser Rollen haben." };
  await db.transaction(async (tx) => {
    await tx.update(boardTemplateStatuses).set({ role: null, isLockColumn: false, isReceiptTrigger: false, allowsAmendment: false }).where(eq(boardTemplateStatuses.templateId, templateId));
    for (const [role, id] of Object.entries(roles)) if (id != null) await tx.update(boardTemplateStatuses).set({ role: role as (typeof boardTemplateStatuses.$inferSelect)["role"] }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("lock")) await tx.update(boardTemplateStatuses).set({ isLockColumn: true }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("receipt")) await tx.update(boardTemplateStatuses).set({ isReceiptTrigger: true }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("amendment")) await tx.update(boardTemplateStatuses).set({ allowsAmendment: true }).where(eq(boardTemplateStatuses.id, id));
  });
  rev(templateId);
  return { success: "Spaltenrollen gespeichert." };
}
