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
import { isLiveTemplateManager } from "@/lib/authz";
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
  const user = await requireTemplateManager();
  const parsed = nameSchema.safeParse(templateNameInput(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<{ id: number } | { error: string }> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const exists = await tx
      .select({ id: boardTemplates.id })
      .from(boardTemplates)
      .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.name, parsed.data.name)))
      .limit(1);
    if (exists.length) return { error: "Template-Name bereits vergeben." };

    const [tpl] = await tx
      .insert(boardTemplates)
      .values({ name: parsed.data.name, description: parsed.data.description ?? null })
      .returning({ id: boardTemplates.id });
    return { id: tpl.id };
  });
  if ("error" in res) return res;
  redirect(`/vorlagen/boards/${res.id}`);
}

export async function renameTemplateAction(
  templateId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return { error: "Ungültig." };
  const parsed = nameSchema.safeParse(templateNameInput(formData));
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const [current] = await tx
      .select({ id: boardTemplates.id })
      .from(boardTemplates)
      .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId)))
      .for("update");
    if (!current) return { error: "Vorlage nicht gefunden." };
    const clash = await tx
      .select({ id: boardTemplates.id })
      .from(boardTemplates)
      .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.name, parsed.data.name)))
      .limit(1);
    if (clash[0] && clash[0].id !== templateId) {
      return { error: "Template-Name bereits vergeben." };
    }
    await tx
      .update(boardTemplates)
      .set({ name: parsed.data.name, description: parsed.data.description ?? null })
      .where(eq(boardTemplates.id, templateId));
    return { success: "Gespeichert." };
  });
  if (res.error) return res;
  rev(templateId);
  return res;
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
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return;
  // Gleiche Grenze wie Board-Spalten (120 Zeichen).
  const name = sanitizeSingleLine(formData.get("name")).trim().slice(0, 120);
  if (!name) return;
  const saved = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    const [template] = await tx.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId))).for("update");
    if (!template) return false;
    const [row] = await tx
      .select({ m: max(boardTemplateStatuses.position) })
      .from(boardTemplateStatuses)
      .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
    await tx
      .insert(boardTemplateStatuses)
      .values({ templateId, name, position: (row?.m ?? -1) + 1 });
    return true;
  });
  if (saved) rev(templateId);
}

export async function renameTemplateStatusAction(
  templateId: number,
  statusId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId) || !isDbId(statusId)) return { error: "Ungültig." };
  const name = sanitizeSingleLine(formData.get("name")).trim().slice(0, 120);
  if (!name) return { error: "Name erforderlich." };
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const [template] = await tx.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId))).for("share");
    if (!template) return { error: "Vorlage nicht gefunden." };
    await tx
      .update(boardTemplateStatuses)
      .set({ name })
      .where(
        and(
          eq(boardTemplateStatuses.id, statusId),
          eq(boardTemplateStatuses.templateId, templateId),
        ),
      );
    return { success: "Gespeichert." };
  });
  if (res.error) return res;
  rev(templateId);
  return res;
}

/** Komplette neue Reihenfolge der Spalten setzen (Drag&Drop). */
export async function reorderTemplateStatusesAction(
  templateId: number,
  orderedIds: number[],
): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return;
  const saved = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    const [template] = await tx.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId))).for("update");
    if (!template) return false;
    const rows = await tx
      .select({ id: boardTemplateStatuses.id })
      .from(boardTemplateStatuses)
      .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
    const valid = new Set(rows.map((r) => r.id));
    // Eindeutige, zur Vorlage gehörende IDs; fehlende Spalten hinten anhängen.
    const ordered = normalizeOrderIds(orderedIds).filter((id) => valid.has(id));
    const placed = new Set(ordered);
    for (const r of rows) if (!placed.has(r.id)) ordered.push(r.id);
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
    return true;
  });
  if (saved) rev(templateId);
}

export async function deleteTemplateStatusAction(
  templateId: number,
  statusId: number,
): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId) || !isDbId(statusId)) return;
  const deleted = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return false;
    const [template] = await tx.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId))).for("share");
    if (!template) return false;
    await tx
      .delete(boardTemplateStatuses)
      .where(
        and(
          eq(boardTemplateStatuses.id, statusId),
          eq(boardTemplateStatuses.templateId, templateId),
        ),
      );
    return true;
  });
  if (deleted) rev(templateId);
}

/** Template inkl. Spalten duplizieren (Name „… - copy", bei Bedarf nummeriert). */
export async function duplicateTemplateAction(templateId: number): Promise<void> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return;
  const newId = await db.transaction(async (tx) => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) return undefined;
    const [orig] = await tx
      .select()
      .from(boardTemplates)
      .where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId)))
      .for("share");
    if (!orig) return undefined;

    // Eindeutigen Namen finden (boardTemplates.name ist UNIQUE).
    const existing = new Set(
      (await tx.select({ name: boardTemplates.name }).from(boardTemplates).where(activeRows.boardTemplates)).map(
        (r) => r.name,
      ),
    );
    let name = `${orig.name} - copy`;
    for (let i = 2; existing.has(name); i++) name = `${orig.name} - copy ${i}`;

    const cols = await tx
      .select()
      .from(boardTemplateStatuses)
      .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)))
      .orderBy(asc(boardTemplateStatuses.position));

    const [tpl] = await tx
      .insert(boardTemplates)
      .values({ name: name.slice(0, 120), description: orig.description })
      .returning({ id: boardTemplates.id });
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
    return tpl.id;
  });
  revalidatePath("/vorlagen/boards");
  if (newId) redirect(`/vorlagen/boards/${newId}`);
}

/**
 * Spaltenrollen einer Vorlage für Antragsboards (Migration 0121). Sie werden beim
 * Erstellen eines Antragsboards vorbelegt und dort noch einmal bestätigt.
 */
export async function saveTemplateRolesAction(templateId: number, _previous: { error?: string; success?: string }, form: FormData): Promise<{ error?: string; success?: string }> {
  const user = await requireTemplateManager();
  if (!isDbId(templateId)) return { error: "Ungültig." };
  const res = await db.transaction(async (tx): Promise<{ error?: string; success?: string }> => {
    if (!(await isLiveTemplateManager(tx, user.id, user.sessionVersion))) {
      return { error: "Fehlende Berechtigung." };
    }
    const [template] = await tx.select({ id: boardTemplates.id }).from(boardTemplates).where(trashAnd(activeRows.boardTemplates, eq(boardTemplates.id, templateId))).for("update");
    if (!template) return { error: "Vorlage nicht gefunden." };
    const columns = await tx.select({ id: boardTemplateStatuses.id }).from(boardTemplateStatuses)
      .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)));
    const known = new Set(columns.map((column) => column.id));
    const pick = (key: string) => { const value = Number(form.get(key)); return known.has(value) ? value : null; };
    const list = (key: string) => [...new Set(form.getAll(key).map(Number))].filter((id) => known.has(id));
    const roles = { rejected: pick("rejected"), withdrawn: pick("withdrawn"), expired: pick("expired"), completed: pick("completed"), receipt_target: pick("receipt_target"), resubmit: pick("resubmit") };
    const singles = Object.values(roles).filter((id): id is number => id != null);
    if (new Set(singles).size !== singles.length) return { error: "Jede Spalte kann höchstens eine dieser Rollen haben." };
    await tx.update(boardTemplateStatuses).set({ role: null, isLockColumn: false, isReceiptTrigger: false, allowsAmendment: false }).where(eq(boardTemplateStatuses.templateId, templateId));
    for (const [role, id] of Object.entries(roles)) if (id != null) await tx.update(boardTemplateStatuses).set({ role: role as (typeof boardTemplateStatuses.$inferSelect)["role"] }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("lock")) await tx.update(boardTemplateStatuses).set({ isLockColumn: true }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("receipt")) await tx.update(boardTemplateStatuses).set({ isReceiptTrigger: true }).where(eq(boardTemplateStatuses.id, id));
    for (const id of list("amendment")) await tx.update(boardTemplateStatuses).set({ allowsAmendment: true }).where(eq(boardTemplateStatuses.id, id));
    return { success: "Spaltenrollen gespeichert." };
  });
  if (res.error) return res;
  rev(templateId);
  return res;
}
