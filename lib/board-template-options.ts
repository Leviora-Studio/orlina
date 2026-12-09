// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and as trashAnd, asc } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardTemplates, boardTemplateStatuses } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";

export type TemplateOption = { id: number; name: string; columns: { name: string; role: string | null; isLockColumn: boolean; isReceiptTrigger: boolean; allowsAmendment: boolean }[] };

/** Board-Vorlagen samt Spalten und vorbelegten Rollen (Erstell-Dialog für Antragsboards). */
export async function listTemplateOptions(): Promise<TemplateOption[]> {
  const templates = await db.select({ id: boardTemplates.id, name: boardTemplates.name }).from(boardTemplates).where(activeRows.boardTemplates).orderBy(asc(boardTemplates.name));
  const columns = await db.select().from(boardTemplateStatuses).where(trashAnd(activeRows.boardTemplateStatuses)).orderBy(asc(boardTemplateStatuses.position), asc(boardTemplateStatuses.id));
  return templates.map((template) => ({ ...template, columns: columns.filter((column) => column.templateId === template.id).map((column) => ({ name: column.name, role: column.role, isLockColumn: column.isLockColumn, isReceiptTrigger: column.isReceiptTrigger, allowsAmendment: column.allowsAmendment })) }));
}

