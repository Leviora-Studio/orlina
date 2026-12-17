// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { accounts, boardAccounts, boards } from "@/lib/db/schema";
import { lockLiveBoardSettings, requireBoardSettingsAccess } from "@/lib/authz";
import { yearAccountIds } from "@/lib/fiscal-years";

type State = { error?: string; success?: string };
const INVALID_ACCOUNTS = "Bitte nur vorhandene, für dieses Board zulässige Konten auswählen.";

/** Erlaubte Konten (Einplanung) und Standardkonto eines Antragsboards speichern. */
export async function saveBoardAccountsAction(boardId: number, _previous: State, data: FormData): Promise<State> {
  const { user, board } = await requireBoardSettingsAccess(boardId);
  if (!board.isApplicationBoard || board.inventoryBoardId != null) return { error: "Diese Einstellung ist nur auf Antragsboards verfügbar." };
  const ids = [...new Set(data.getAll("accountId").map(Number))];
  const defaultId = Number(data.get("defaultAccountId")) || null;
  if (ids.length > 200 || [...ids, ...(defaultId != null ? [defaultId] : [])].some((id) => !Number.isSafeInteger(id) || id < 1 || id > 2147483647)) return { error: "Ungültige Kontoauswahl." };
  if (defaultId != null && ids.length && !ids.includes(defaultId)) return { error: "Das Standardkonto muss zu den ausgewählten Konten gehören." };
  const wanted = [...new Set([...ids, ...(defaultId ? [defaultId] : [])])];
  const res = await db.transaction(async (tx): Promise<State> => {
    const [lockedBoard] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId))).for("update");
    if (!lockedBoard || !lockedBoard.isApplicationBoard || lockedBoard.inventoryBoardId != null) {
      return { error: "Diese Einstellung ist nur auf Antragsboards verfügbar." };
    }
    const live = await lockLiveBoardSettings(tx, user.id, boardId, user.sessionVersion);
    if (!live) return { error: "Kein Zugriff." };
    if (wanted.length) {
      const found = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(activeRows.accounts, inArray(accounts.id, wanted)))
        .for("share");
      const yearAccounts = await yearAccountIds(lockedBoard, tx);
      if (found.length !== wanted.length || (yearAccounts && wanted.some((id) => !yearAccounts.includes(id)))) {
        return { error: INVALID_ACCOUNTS };
      }
    }
    await tx.delete(boardAccounts).where(eq(boardAccounts.boardId, boardId));
    if (ids.length) await tx.insert(boardAccounts).values(ids.map((accountId) => ({ boardId, accountId })));
    await tx.update(boards).set({ defaultAccountId: defaultId }).where(eq(boards.id, boardId));
    return { success: "Konten gespeichert." };
  });
  if (res.error) return res;
  revalidatePath(`/intern/board/${boardId}`, "layout");
  return res;
}
