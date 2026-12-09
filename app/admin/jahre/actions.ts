// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import {
  FiscalYearError, addYearAccount, archiveFiscalYear, assignBoardToYear, closeApplicationBoard, closeCashbook,
  closeFinanceBoard, createFiscalYear, deleteFiscalYear, grantArchiveAccess, moveCashbookEntries, removeYearAccount, removeYearBoard, revokeArchiveAccess, transferCards,
} from "@/lib/fiscal-years";

export type YearState = { error?: string; success?: string; hints?: string[] };

async function run(yearId: number | null, task: () => Promise<string | { success: string; hints?: string[] }>): Promise<YearState> {
  try {
    const result = await task();
    revalidatePath("/admin/jahre", "layout");
    revalidatePath("/archiv", "layout");
    if (yearId) revalidatePath(`/admin/jahre/${yearId}`);
    return typeof result === "string" ? { success: result } : result;
  } catch (error) {
    if (error instanceof FiscalYearError) return { error: error.message };
    // Database triggers (closed/archived) arrive wrapped by Drizzle; show their message.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : "";
    if (/gesperrt|archiviert|unveränderlich|Buchungen im Kassenbuch/.test(cause)) return { error: cause };
    throw error;
  }
}
const num = (data: FormData, key: string) => Number(data.get(key)) || null;

export async function createFiscalYearAction(_previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  let id: number;
  try { id = await createFiscalYear(user, Number(data.get("year"))); }
  catch (error) { if (error instanceof FiscalYearError) return { error: error.message }; throw error; }
  revalidatePath("/admin/jahre");
  redirect(`/admin/jahre/${id}`);
}

export async function addYearAccountAction(yearId: number, _previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  const accountId = num(data, "accountId");
  if (!accountId) return { error: "Bitte ein Konto auswählen." };
  return run(yearId, async () => {
    await addYearAccount(user, yearId, accountId, { cashbookId: num(data, "cashbookId"), financeBoardId: num(data, "financeBoardId"), templateId: num(data, "templateId") });
    return "Konto mit Kassenbuch und Finanzübersicht hinzugefügt.";
  });
}

export async function deleteFiscalYearAction(yearId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  try { await deleteFiscalYear(user, yearId, confirmation); }
  catch (error) { if (error instanceof FiscalYearError) return { error: error.message }; throw error; }
  revalidatePath("/admin/jahre", "layout");
  redirect("/admin/jahre");
}

export async function removeYearAccountAction(yearId: number, accountId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await removeYearAccount(user, yearId, accountId, confirmation); return "Konto mit leerem Kassenbuch und leerer Finanzübersicht aus dem Jahr entfernt."; });
}

export async function removeYearBoardAction(yearId: number, boardId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await removeYearBoard(user, yearId, boardId, confirmation); return "Leeres Antragsboard gelöscht."; });
}

export async function assignBoardToYearAction(yearId: number, _previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  const boardId = num(data, "boardId");
  if (!boardId) return { error: "Bitte ein Antragsboard auswählen." };
  return run(yearId, async () => { await assignBoardToYear(user, boardId, yearId); return "Antragsboard dem Haushaltsjahr zugeordnet."; });
}

export async function transferCardsAction(yearId: number, _previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  const cardIds = data.getAll("cardId").map(Number);
  const targetBoardId = num(data, "targetBoardId"), targetStatusId = num(data, "targetStatusId");
  if (!cardIds.length || !targetBoardId || !targetStatusId) return { error: "Bitte Karten, Zielboard und Zielspalte auswählen." };
  return run(yearId, async () => ({ success: `${cardIds.length} Karte(n) übertragen.`, hints: await transferCards(user, cardIds, targetBoardId, targetStatusId) }));
}

export async function moveCashbookEntriesAction(yearId: number, targetCashbookId: number, _previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  const entryIds = data.getAll("entryId").map(Number);
  if (!entryIds.length) return { error: "Bitte mindestens einen Vorgang auswählen." };
  return run(yearId, async () => ({ success: "Vorgänge in das Kassenbuch des Folgejahres verschoben.", hints: await moveCashbookEntries(user, entryIds, targetCashbookId) }));
}

export async function closeBoardAction(yearId: number, boardId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await closeApplicationBoard(user, boardId, confirmation); return "Antragsboard gesperrt."; });
}
export async function closeCashbookAction(yearId: number, cashbookId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await closeCashbook(user, cashbookId, confirmation); return "Kassenbuch gesperrt."; });
}
export async function closeFinanceBoardAction(yearId: number, financeBoardId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await closeFinanceBoard(user, financeBoardId, confirmation); return "Finanzübersicht gesperrt."; });
}
export async function archiveYearAction(yearId: number, confirmation: string): Promise<YearState> {
  const user = await requireAdmin();
  return run(yearId, async () => { await archiveFiscalYear(user, yearId, confirmation); return "Haushaltsjahr archiviert."; });
}

export async function grantArchiveAction(_previous: YearState, data: FormData): Promise<YearState> {
  const user = await requireAdmin();
  const kind = data.get("kind") === "group" ? "group" : "user";
  const subjectId = num(data, "subjectId");
  if (!subjectId) return { error: kind === "group" ? "Bitte eine Gruppe auswählen." : "Bitte eine Person auswählen." };
  try { await grantArchiveAccess(user, kind, subjectId); }
  catch (error) { if (error instanceof FiscalYearError) return { error: error.message }; throw error; }
  revalidatePath("/admin/archiv");
  return { success: "Lesende Archiv-Freigabe erteilt." };
}
export async function revokeArchiveAction(grantId: number): Promise<void> {
  const user = await requireAdmin();
  await revokeArchiveAccess(user, grantId);
  revalidatePath("/admin/archiv");
}
