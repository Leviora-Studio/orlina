// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { accounts, boardAccounts, boards } from "@/lib/db/schema";
import { requireBoardSettingsAccess } from "@/lib/authz";
import { yearAccountIds } from "@/lib/fiscal-years";

type State = { error?: string; success?: string };

/** Erlaubte Konten (Einplanung) und Standardkonto eines Antragsboards speichern. */
export async function saveBoardAccountsAction(boardId: number, _previous: State, data: FormData): Promise<State> {
  const { board } = await requireBoardSettingsAccess(boardId);
  if (!board.isApplicationBoard || board.inventoryBoardId != null) return { error: "Diese Einstellung ist nur auf Antragsboards verfügbar." };
  const ids = [...new Set(data.getAll("accountId").map(Number))];
  const defaultId = Number(data.get("defaultAccountId")) || null;
  if (ids.length > 200 || [...ids, ...(defaultId != null ? [defaultId] : [])].some((id) => !Number.isSafeInteger(id) || id < 1 || id > 2147483647)) return { error: "Ungültige Kontoauswahl." };
  if (defaultId != null && ids.length && !ids.includes(defaultId)) return { error: "Das Standardkonto muss zu den ausgewählten Konten gehören." };
  const wanted = [...new Set([...ids, ...(defaultId ? [defaultId] : [])])];
  const found = wanted.length ? await db.select({ id: accounts.id }).from(accounts).where(and(activeRows.accounts, inArray(accounts.id, wanted))) : [];
  if (found.length !== wanted.length) return { error: "Bitte nur vorhandene Konten auswählen." };
  const yearAccounts = await yearAccountIds(board);
  if (yearAccounts && wanted.some((id) => !yearAccounts.includes(id))) return { error: "Bitte nur Konten des Haushaltsjahres dieses Boards auswählen." };
  await db.transaction(async (tx) => {
    await tx.select({ id: boards.id }).from(boards).where(and(activeRows.boards, eq(boards.id, boardId))).for("update");
    await tx.delete(boardAccounts).where(eq(boardAccounts.boardId, boardId));
    if (ids.length) await tx.insert(boardAccounts).values(ids.map((accountId) => ({ boardId, accountId })));
    await tx.update(boards).set({ defaultAccountId: defaultId }).where(eq(boards.id, boardId));
  });
  revalidatePath(`/intern/board/${boardId}`, "layout");
  return { success: "Konten gespeichert." };
}
