// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { accounts, boards, cashbooks, users, financeBoards, financeBoardSources } from "@/lib/db/schema";
import { lockLiveFinanceActor, requireFinanceManage } from "@/lib/finance";
import { cashbookPermission, requireCashbook } from "@/lib/cashbook/access";
import { isAccountYearArchived, isFiscalYearArchived } from "@/lib/archive-access";
import { isDbId } from "@/lib/db-id";

type State = { error?: string; success?: string };
/** Für Nutzer bestimmte Ablehnung; alle anderen Fehler ergeben eine allgemeine Meldung. */
class LinkError extends Error {}

export async function linkFinanceCashbookAction(id: number, _previous: State, data: FormData): Promise<State> {
  const { user } = await requireFinanceManage(id);
  const rawBookId = data.get("cashbookId");
  const bookId = rawBookId ? Number(rawBookId) : null;
  if (bookId !== null && !isDbId(bookId)) return { error: "Kassenbuch nicht verfügbar." };
  try {
    await db.transaction(async (tx) => {
      const live = await lockLiveFinanceActor(tx, user, id, "manage");
      if (!live) throw new LinkError("Kein Zugriff.");
      if (bookId != null) {
        const sources = await tx.select().from(financeBoardSources).where(eq(financeBoardSources.financeBoardId, id));
        if (sources.some((source) => !source.accountId)) throw new LinkError("Bitte zuerst für jedes Quell-Antragsboard ein Konto festlegen.");
        const [lockedBook] = await tx.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, eq(cashbooks.id, bookId))).for("share");
        if (!lockedBook) throw new LinkError("Kassenbuch nicht verfügbar.");
        const { book, permission } = await requireCashbook(live.user, bookId, "read", tx);
        if (permission === "office") throw new LinkError("Zum Verknüpfen ist mindestens Lesezugriff erforderlich.");
        // Kassenbücher archivierter Jahre sind Archivinhalt; eine offene Übersicht gäbe sie sonst an ihre Freigaben weiter.
        if (await isAccountYearArchived(book.accountId, book.year, tx)) throw new LinkError("Kassenbücher archivierter Haushaltsjahre können nicht verknüpft werden.");
        const [owner] = await tx.select().from(users).where(eq(users.id, live.fb.ownerId)).for("share");
        if (!owner || !["manage", "read", "write"].includes(await cashbookPermission(owner, book, tx) ?? "")) throw new LinkError("Der Eigentümer der Finanzübersicht benötigt Lesezugriff auf das Kassenbuch.");
        const sourceBoardIds = [...new Set(sources.map((s) => s.boardId))].sort((a, b) => a - b);
        if (sourceBoardIds.length) {
          const lockedBoards = await tx.select().from(boards).where(trashAnd(activeRows.boards, inArray(boards.id, sourceBoardIds))).for("share");
          const boardMap = new Map(lockedBoards.map((b) => [b.id, b]));
          for (const source of sources) {
            const board = boardMap.get(source.boardId);
            if (!board?.isApplicationBoard) throw new LinkError("Bitte ausschließlich Antragsboards als Quellen verwenden.");
            if (await isFiscalYearArchived(board.fiscalYearId, tx)) throw new LinkError("Antragsboards archivierter Haushaltsjahre können nicht als Quelle verwendet werden.");
          }
        }
      }
      await tx.update(financeBoards).set({ cashbookId: bookId }).where(eq(financeBoards.id, id));
    });
    revalidatePath(`/finanzen/${id}`, "layout");
    return { success: "Gespeichert." };
  } catch (error) {
    return { error: error instanceof LinkError ? error.message : "Verknüpfung konnte nicht gespeichert werden." };
  }
}

export async function financeSourceAccountAction(id: number, boardId: number, _previous: State, data: FormData): Promise<State> {
  const { user } = await requireFinanceManage(id);
  if (!isDbId(boardId)) return { error: "Quell-Board nicht verfügbar." };
  const rawAccountId = data.get("accountId");
  const accountId = rawAccountId ? Number(rawAccountId) : null;
  if (accountId !== null && !isDbId(accountId)) return { error: "Konto nicht verfügbar." };
  const err = await db.transaction(async (tx): Promise<string | null> => {
    const live = await lockLiveFinanceActor(tx, user, id, "manage");
    if (!live) return "Kein Zugriff.";
    if (live.fb.cashbookId && !accountId) return "Bei verknüpftem Kassenbuch ist ein Konto je Antragsboard erforderlich.";
    if (accountId != null) {
      const [acc] = await tx.select({ id: accounts.id }).from(accounts).where(trashAnd(activeRows.accounts, eq(accounts.id, accountId))).for("share").limit(1);
      if (!acc) return "Konto nicht verfügbar.";
    }
    await tx.update(financeBoardSources).set({ accountId }).where(and(eq(financeBoardSources.financeBoardId, id), eq(financeBoardSources.boardId, boardId)));
    return null;
  });
  if (err) return { error: err };
  revalidatePath(`/finanzen/${id}`, "layout");
  return { success: "Gespeichert." };
}
