// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Fiscal years, closing and archive (Migration 0119). Every mutation here is an
// admin-only, session-bound action; the database triggers enforce the closed and
// archived states independently of these checks.
import { boardRoleIssues, finalStatusIds } from "@/lib/application-board-roles";
import { systemUserId } from "@/lib/system-user";
import { activeRows } from "@/lib/trash-visibility";
import { and, asc, desc, eq, inArray, isNotNull, isNull, max, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  accounts, archiveAccess, boardAccounts, boardInstructionForms, boardOwners, boardStatuses, boards, cardActivity, cards, cashbookAccess, cashbookActivity,
  cashbookArchiveJobs, cashbookDocumentJobs, cashbookEntries, cashbooks, financeBoardSources, financeBoards, fiscalYearAccounts,
  financeBoardOwners, financePlanItems, fiscalYears, groups, nextcloudArchiveJobs, trashEntries, users, type Board, type User,
} from "@/lib/db/schema";
import { isAccountYearArchived } from "@/lib/archive-access";
import { isLiveAdmin } from "@/lib/authz";
export { isArchiveReader, isFiscalYearArchived, isAccountYearArchived } from "@/lib/archive-access";
import { defaultCashbookConfig } from "@/lib/cashbook-types";
import { activity as cashbookActivityEntry } from "@/lib/cashbook/service";
import { copyFinanceTemplate } from "@/lib/finance-template-copy";
import { loadFinanceData, type ExpenseView } from "@/lib/finance-data";
import { cashbookAccountYearTaken, accountYearTaken } from "@/lib/finance-accounts";
import { getCashbookBudgetTitles } from "@/lib/budget-title-catalog";
import { formatCents } from "@/lib/money";

export class FiscalYearError extends Error {}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

export const CLOSE_WORD = "SPERREN";
export const ARCHIVE_WORD = "ARCHIVIEREN";

function requireActiveAdmin(user: User) {
  if (!user.isActive || user.role !== "admin") throw new FiscalYearError("Nur Administrationskonten dürfen Haushaltsjahre verwalten.");
}
/**
 * Re-reads the acting admin inside the writing transaction (FOR SHARE): a demotion or
 * deactivation during slow work (finance comparison, queued closings) is not overtaken.
 */
async function lockLiveAdmin(tx: Tx, user: User) {
  if (!await isLiveAdmin(tx, user.id, user.sessionVersion)) throw new FiscalYearError("Nur Administrationskonten dürfen Haushaltsjahre verwalten.");
}
function requireWord(input: unknown, word: string) {
  if (typeof input !== "string" || input.trim() !== word) throw new FiscalYearError(`Bitte ${word} genau so eingeben.`);
}
function validId(id: unknown): id is number {
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 && id <= 2147483647;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export type YearResource = { id: number; name: string; closedAt: Date | null };
export type YearAccountRow = { accountId: number; accountName: string; cashbook: YearResource | null; financeBoard: YearResource | null };
export type YearOverview = {
  id: number; year: number; archivedAt: Date | null;
  accounts: YearAccountRow[];
  boards: (YearResource & { completedStatusId: number | null })[];
};

export async function listFiscalYears() {
  return db.select().from(fiscalYears).orderBy(desc(fiscalYears.year));
}

export async function fiscalYearOverview(id: number, reader: Reader = db): Promise<YearOverview | null> {
  const [year] = await reader.select().from(fiscalYears).where(eq(fiscalYears.id, id));
  if (!year) return null;
  const accountRows = await reader.select({ accountId: accounts.id, accountName: accounts.name }).from(fiscalYearAccounts)
    .innerJoin(accounts, eq(accounts.id, fiscalYearAccounts.accountId))
    .where(eq(fiscalYearAccounts.fiscalYearId, id)).orderBy(asc(accounts.position), asc(accounts.name));
  const ids = accountRows.map(row => row.accountId);
  const books = ids.length ? await reader.select({ id: cashbooks.id, name: cashbooks.name, closedAt: cashbooks.closedAt, accountId: cashbooks.accountId })
    .from(cashbooks).where(and(activeRows.cashbooks, inArray(cashbooks.accountId, ids), eq(cashbooks.year, year.year))) : [];
  const finances = ids.length ? await reader.select({ id: financeBoards.id, name: financeBoards.name, closedAt: financeBoards.closedAt, accountId: financeBoards.accountId })
    .from(financeBoards).where(and(activeRows.financeBoards, inArray(financeBoards.accountId, ids), eq(financeBoards.year, year.year))) : [];
  const yearBoards = await reader.select({ id: boards.id, name: boards.name, closedAt: boards.closedAt, completedStatusId: boards.completedStatusId })
    .from(boards).where(and(activeRows.boards, eq(boards.fiscalYearId, id))).orderBy(asc(boards.name));
  const pick = (rows: { id: number; name: string; closedAt: Date | null; accountId: number | null }[], accountId: number) => {
    const row = rows.find(item => item.accountId === accountId);
    return row ? { id: row.id, name: row.name, closedAt: row.closedAt } : null;
  };
  return {
    id: year.id, year: year.year, archivedAt: year.archivedAt,
    accounts: accountRows.map(row => ({ ...row, cashbook: pick(books, row.accountId), financeBoard: pick(finances, row.accountId) })),
    boards: yearBoards,
  };
}

/** Archived years with their resources, for the archive area. */
export async function archivedYears() {
  const years = await db.select().from(fiscalYears).where(isNotNull(fiscalYears.archivedAt)).orderBy(desc(fiscalYears.year));
  const result: YearOverview[] = [];
  for (const year of years) { const overview = await fiscalYearOverview(year.id); if (overview) result.push(overview); }
  return result;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export async function createFiscalYear(user: User, year: number): Promise<number> {
  requireActiveAdmin(user);
  if (!Number.isInteger(year) || year < 1900 || year > 9998) throw new FiscalYearError("Bitte ein gültiges Jahr zwischen 1900 und 9998 eingeben.");
  return db.transaction(async (tx) => {
    await lockLiveAdmin(tx, user);
    const [existing] = await tx.select({ id: fiscalYears.id }).from(fiscalYears).where(eq(fiscalYears.year, year));
    if (existing) throw new FiscalYearError(`Das Haushaltsjahr ${year} gibt es bereits.`);
    const [row] = await tx.insert(fiscalYears).values({ year, createdBy: user.id }).returning();
    return row.id;
  });
}

async function lockOpenYear(tx: Tx, yearId: number) {
  const [year] = await tx.select().from(fiscalYears).where(eq(fiscalYears.id, yearId)).for("update");
  if (!year) throw new FiscalYearError("Das Haushaltsjahr ist nicht verfügbar.");
  if (year.archivedAt) throw new FiscalYearError("Das Haushaltsjahr ist archiviert und unveränderlich.");
  return year;
}

export type AddAccountOptions = { cashbookId?: number | null; financeBoardId?: number | null; templateId?: number | null };

/**
 * Adds an account to a year with exactly one cashbook and one finance overview:
 * either newly created or an existing one without account (Bestand) assigned to it.
 */
export async function addYearAccount(user: User, yearId: number, accountId: number, options: AddAccountOptions = {}) {
  requireActiveAdmin(user);
  if (!validId(yearId) || !validId(accountId)) throw new FiscalYearError("Ungültige Auswahl.");
  return db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const year = await lockOpenYear(tx, yearId);
    const [account] = await tx.select().from(accounts).where(and(activeRows.accounts, eq(accounts.id, accountId))).for("share");
    if (!account) throw new FiscalYearError("Das Konto ist nicht verfügbar.");
    const [member] = await tx.select().from(fiscalYearAccounts).where(and(eq(fiscalYearAccounts.fiscalYearId, yearId), eq(fiscalYearAccounts.accountId, accountId)));
    if (member) throw new FiscalYearError(`Das Konto gehört bereits zum Haushaltsjahr ${year.year}.`);
    await tx.insert(fiscalYearAccounts).values({ fiscalYearId: yearId, accountId });

    if (await cashbookAccountYearTaken(accountId, year.year, options.cashbookId ?? null, tx)) throw new FiscalYearError(`Für dieses Konto gibt es bereits ein Kassenbuch ${year.year}.`);
    const sysId = await systemUserId(tx);
    if (options.cashbookId != null) {
      if (!validId(options.cashbookId)) throw new FiscalYearError("Ungültiges Kassenbuch.");
      const [book] = await tx.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, options.cashbookId))).for("update");
      // Personeneigene Kassenbücher anderer Personen dürfen auch durch Admins nicht übernommen werden (ORL-013).
      if (!book || book.closedAt || book.year !== year.year || (book.accountId != null && book.accountId !== accountId) || (book.ownerId !== user.id && book.ownerId !== sysId)) throw new FiscalYearError(`Bitte ein offenes Kassenbuch des Jahres ${year.year} ohne anderes Konto wählen.`);
      await tx.update(cashbooks).set({ accountId, ownerId: sysId }).where(eq(cashbooks.id, book.id));
      await cashbookActivityEntry(tx, user, book.id, null, "settings", { before: { accountId: book.accountId }, after: { accountId }, comment: `Dem Haushaltsjahr ${year.year} zugeordnet` });
    } else {
      const [book] = await tx.insert(cashbooks).values({ name: `Kassenbuch ${account.name} ${year.year}`.slice(0, 120), year: year.year, ownerId: sysId, config: defaultCashbookConfig, accountId }).returning();
      await cashbookActivityEntry(tx, user, book.id, null, "created", { name: book.name, year: book.year, accountId });
    }

    if (await accountYearTaken(accountId, year.year, options.financeBoardId ?? null, tx)) throw new FiscalYearError(`Für dieses Konto gibt es bereits eine Finanzübersicht ${year.year}.`);
    if (options.financeBoardId != null) {
      if (!validId(options.financeBoardId)) throw new FiscalYearError("Ungültige Finanzübersicht.");
      const [fb] = await tx.select().from(financeBoards).where(and(activeRows.financeBoards, eq(financeBoards.id, options.financeBoardId))).for("update");
      if (!fb || fb.closedAt || (fb.accountId != null && (fb.accountId !== accountId || fb.year !== year.year))) throw new FiscalYearError("Bitte eine offene Finanzübersicht ohne anderes Konto oder Jahr wählen.");
      await tx.delete(financeBoardOwners).where(eq(financeBoardOwners.boardId, fb.id));
      await tx.update(financeBoards).set({ accountId, year: year.year, ownerId: await systemUserId(tx) }).where(eq(financeBoards.id, fb.id));
    } else {
      const [fb] = await tx.insert(financeBoards).values({ name: `${account.name} ${year.year}`.slice(0, 120), ownerId: await systemUserId(tx), legacySources: false, accountId, year: year.year }).returning();
      if (options.templateId != null) {
        if (!validId(options.templateId)) throw new FiscalYearError("Ungültige Haushaltsplan-Vorlage.");
        await copyFinanceTemplate(tx, options.templateId, fb.id);
      }
    }
  });
}

export const REMOVE_WORD = "ENTFERNEN";
export const DELETE_YEAR_WORD = "LÖSCHEN";

/** Why an account can no longer be removed from a year (empty list = removable). */
export async function yearAccountRemovalBlockers(yearId: number, accountId: number, reader: Pick<typeof db, "select" | "execute"> = db): Promise<string[]> {
  const [year] = await reader.select().from(fiscalYears).where(eq(fiscalYears.id, yearId));
  if (!year) return ["Das Haushaltsjahr ist nicht verfügbar."];
  if (year.archivedAt) return ["Das Haushaltsjahr ist archiviert."];
  const problems: string[] = [];
  const books = await reader.select().from(cashbooks).where(and(eq(cashbooks.accountId, accountId), eq(cashbooks.year, year.year), isNull(cashbooks.deletedAt)));
  for (const book of books) {
    if (book.closedAt) problems.push(`Das Kassenbuch „${book.name}“ ist gesperrt.`);
    const [entry] = await reader.select({ id: cashbookEntries.id }).from(cashbookEntries).where(eq(cashbookEntries.cashbookId, book.id)).limit(1);
    if (entry) problems.push(`Im Kassenbuch „${book.name}“ gibt es bereits Vorgänge.`);
    if (book.config.templatePath) problems.push(`Für das Kassenbuch „${book.name}“ ist bereits ein Anweisungsformular hinterlegt.`);
  }
  const finances = await reader.select().from(financeBoards).where(and(eq(financeBoards.accountId, accountId), eq(financeBoards.year, year.year), isNull(financeBoards.deletedAt)));
  for (const fb of finances) {
    if (fb.closedAt) problems.push(`Die Finanzübersicht „${fb.name}“ ist gesperrt.`);
    if (fb.legacySources) problems.push(`„${fb.name}“ ist eine zugeordnete bisherige Finanzübersicht.`);
    const [item] = await reader.select({ id: financePlanItems.id }).from(financePlanItems).where(eq(financePlanItems.financeBoardId, fb.id)).limit(1);
    if (item) problems.push(`Die Finanzübersicht „${fb.name}“ hat bereits einen Haushaltsplan.`);
  }
  const yearBoards = await reader.select({ id: boards.id, name: boards.name, defaultAccountId: boards.defaultAccountId }).from(boards).where(eq(boards.fiscalYearId, yearId));
  const boardIds = yearBoards.map((board) => board.id);
  const defaults = yearBoards.filter((board) => board.defaultAccountId === accountId);
  if (defaults.length) problems.push(`Das Konto ist Standardkonto von Antragsboards des Jahres: ${defaults.map((board) => board.name).join(", ")}.`);
  if (boardIds.length) {
    const used = await reader.select({ boardId: boardAccounts.boardId }).from(boardAccounts).where(and(eq(boardAccounts.accountId, accountId), inArray(boardAccounts.boardId, boardIds)));
    if (used.length) problems.push(`Das Konto ist für Antragsboards des Jahres freigegeben: ${yearBoards.filter((board) => used.some((row) => row.boardId === board.id)).map((board) => board.name).join(", ")}.`);
    const planned = await reader.execute<{ id: number }>(sql`select c.id from cards c where c.board_id in (${sql.join(boardIds.map((id) => sql`${id}`), sql`, `)}) and (
      exists (select 1 from card_budget_plans p where p.card_id = c.id and p.allocations @> jsonb_build_array(jsonb_build_object('accountId', ${accountId}::integer)))
      or exists (select 1 from card_budget_positions p where p.card_id = c.id and p.account_id = ${accountId})
      or c.account_id = ${accountId}) limit 1`);
    if (planned.rows.length) problems.push("Auf Antragsboards des Jahres gibt es bereits Einplanungen auf diesem Konto.");
  }
  return problems;
}

/**
 * Removes an account from a year together with its still empty cashbook and finance
 * overview. Only possible while nothing is attached (see yearAccountRemovalBlockers).
 */
export async function removeYearAccount(user: User, yearId: number, accountId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, REMOVE_WORD);
  if (!validId(yearId) || !validId(accountId)) throw new FiscalYearError("Ungültige Auswahl.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const year = await lockOpenYear(tx, yearId);
    const [member] = await tx.select().from(fiscalYearAccounts).where(and(eq(fiscalYearAccounts.fiscalYearId, yearId), eq(fiscalYearAccounts.accountId, accountId))).for("update");
    if (!member) throw new FiscalYearError("Das Konto gehört nicht zu diesem Haushaltsjahr.");
    const books = await tx.select().from(cashbooks).where(and(eq(cashbooks.accountId, accountId), eq(cashbooks.year, year.year), isNull(cashbooks.deletedAt))).for("update");
    const finances = await tx.select().from(financeBoards).where(and(eq(financeBoards.accountId, accountId), eq(financeBoards.year, year.year), isNull(financeBoards.deletedAt))).for("update");
    const problems = await yearAccountRemovalBlockers(yearId, accountId, tx);
    if (problems.length) throw new FiscalYearError(`Das Konto kann nicht mehr aus dem Jahr entfernt werden, weil bereits etwas daran hängt:\n${problems.join("\n")}`);
    await deleteEmptyYearAccount(tx, yearId, accountId, books.map((book) => book.id), finances.map((fb) => fb.id));
  });
}

/** Deletes the (checked) empty cashbooks and finance overviews of a year account and the membership. */
async function deleteEmptyYearAccount(tx: Tx, yearId: number, accountId: number, cashbookIds: number[], financeBoardIds: number[]) {
  for (const id of cashbookIds) {
    await tx.execute(sql`select set_config('orlina.year_remove', ${String(id)}, true)`);
    await tx.delete(cashbookActivity).where(eq(cashbookActivity.cashbookId, id));
    await tx.execute(sql`select set_config('orlina.year_remove', '', true)`);
    await tx.delete(cashbookAccess).where(eq(cashbookAccess.cashbookId, id));
    await tx.delete(cashbooks).where(eq(cashbooks.id, id));
  }
  for (const id of financeBoardIds) await tx.delete(financeBoards).where(eq(financeBoards.id, id));
  await tx.delete(fiscalYearAccounts).where(and(eq(fiscalYearAccounts.fiscalYearId, yearId), eq(fiscalYearAccounts.accountId, accountId)));
}

/**
 * Why application boards are no longer empty (empty list = removable). Cards in the
 * card recycle bin still count; a stored instruction form or public routing blocks too.
 */
async function emptyBoardBlockers(list: Board[], reader: Pick<typeof db, "select" | "execute">): Promise<string[]> {
  const problems: string[] = [];
  for (const board of list) {
    if (board.closedAt) problems.push(`Das Antragsboard „${board.name}“ ist gesperrt.`);
    const [card] = await reader.select({ id: cards.id }).from(cards).where(eq(cards.boardId, board.id)).limit(1);
    if (card) problems.push(`Auf dem Antragsboard „${board.name}“ gibt es bereits Karten (auch im Papierkorb).`);
    const [bin] = await reader.select({ id: trashEntries.id }).from(trashEntries).where(and(inArray(trashEntries.kind, ["card", "attachment"]), inArray(trashEntries.state, ["trashed", "purging"]), sql`${trashEntries.context}->>'boardId' = ${String(board.id)}`)).limit(1);
    if (bin) problems.push(`Im Papierkorb des Antragsboards „${board.name}“ liegen noch Karten oder Dateien.`);
    const [form] = await reader.select({ boardId: boardInstructionForms.boardId }).from(boardInstructionForms).where(eq(boardInstructionForms.boardId, board.id)).limit(1);
    if (form) problems.push(`Für das Antragsboard „${board.name}“ ist ein Anweisungsformular hinterlegt.`);
  }
  if (list.length) {
    const ids = sql.join(list.map((board) => sql`${board.id}`), sql`, `);
    const routed = await reader.execute<{ name: string }>(sql`select name from locations where target_board_id in (${ids}) union all select name from feedback_areas where target_board_id in (${ids})`);
    if (routed.rows.length) problems.push(`Öffentliche Formulare leiten noch auf ${list.length === 1 ? `das Antragsboard „${list[0].name}“` : "Antragsboards des Jahres"}: ${routed.rows.map((row) => row.name).join(", ")}.`);
  }
  return problems;
}

/** Why a year application board can no longer be deleted (empty list = deletable). */
export async function yearBoardRemovalBlockers(yearId: number, boardId: number, reader: Pick<typeof db, "select" | "execute"> = db): Promise<string[]> {
  const [year] = await reader.select().from(fiscalYears).where(eq(fiscalYears.id, yearId));
  if (!year) return ["Das Haushaltsjahr ist nicht verfügbar."];
  if (year.archivedAt) return ["Das Haushaltsjahr ist archiviert."];
  const [board] = await reader.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId), eq(boards.fiscalYearId, yearId)));
  if (!board) return ["Das Antragsboard gehört nicht zu diesem Haushaltsjahr."];
  return emptyBoardBlockers([board], reader);
}

/**
 * Deletes a still completely empty application board of an open year ("Board löschen"). Created and
 * assigned boards alike are deleted permanently (year boards belong to the system, so
 * there is no previous owner to hand it back to), including columns, fields and grants.
 */
export async function removeYearBoard(user: User, yearId: number, boardId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, DELETE_YEAR_WORD);
  if (!validId(yearId) || !validId(boardId)) throw new FiscalYearError("Ungültige Auswahl.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    await lockOpenYear(tx, yearId);
    const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId), eq(boards.fiscalYearId, yearId))).for("update");
    if (!board) throw new FiscalYearError("Das Antragsboard gehört nicht zu diesem Haushaltsjahr.");
    const problems = await yearBoardRemovalBlockers(yearId, boardId, tx);
    if (problems.length) throw new FiscalYearError(`Das Antragsboard kann nicht mehr gelöscht werden, weil es nicht mehr leer ist:\n${problems.join("\n")}`);
    await tx.delete(boards).where(eq(boards.id, boardId));
  });
}

/** Why a whole year can no longer be deleted (empty list = deletable). */
export async function fiscalYearDeletionBlockers(yearId: number, reader: Pick<typeof db, "select" | "execute"> = db): Promise<string[]> {
  const [year] = await reader.select().from(fiscalYears).where(eq(fiscalYears.id, yearId));
  if (!year) return ["Das Haushaltsjahr ist nicht verfügbar."];
  if (year.archivedAt) return ["Das Haushaltsjahr ist archiviert."];
  const problems: string[] = [];
  const yearBoards = await reader.select().from(boards).where(eq(boards.fiscalYearId, yearId));
  problems.push(...await emptyBoardBlockers(yearBoards, reader));
  for (const member of await reader.select({ accountId: fiscalYearAccounts.accountId }).from(fiscalYearAccounts).where(eq(fiscalYearAccounts.fiscalYearId, yearId))) {
    for (const problem of await yearAccountRemovalBlockers(yearId, member.accountId, reader)) if (!problem.startsWith("Das Konto ist für Antragsboards des Jahres freigegeben")) problems.push(problem);
  }
  return [...new Set(problems)];
}

/**
 * Deletes a whole open year while it is still empty: no cards on its application boards,
 * no cashbook entries, no household plan entries, nothing closed. Boards, cashbooks,
 * finance overviews and memberships are deleted permanently.
 */
export async function deleteFiscalYear(user: User, yearId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, DELETE_YEAR_WORD);
  if (!validId(yearId)) throw new FiscalYearError("Ungültiges Haushaltsjahr.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const year = await lockOpenYear(tx, yearId);
    const yearBoards = await tx.select().from(boards).where(eq(boards.fiscalYearId, yearId)).for("update");
    const members = await tx.select().from(fiscalYearAccounts).where(eq(fiscalYearAccounts.fiscalYearId, yearId)).for("update");
    const books = members.length ? await tx.select().from(cashbooks).where(and(inArray(cashbooks.accountId, members.map((m) => m.accountId)), eq(cashbooks.year, year.year), isNull(cashbooks.deletedAt))).for("update") : [];
    const finances = members.length ? await tx.select().from(financeBoards).where(and(inArray(financeBoards.accountId, members.map((m) => m.accountId)), eq(financeBoards.year, year.year), isNull(financeBoards.deletedAt))).for("update") : [];
    const problems = await fiscalYearDeletionBlockers(yearId, tx);
    if (problems.length) throw new FiscalYearError(`Das Haushaltsjahr ${year.year} kann nicht mehr gelöscht werden, weil bereits Inhalte vorhanden sind:\n${problems.join("\n")}`);
    for (const board of yearBoards) await tx.delete(boards).where(eq(boards.id, board.id));
    for (const member of members) await deleteEmptyYearAccount(tx, yearId, member.accountId, books.filter((b) => b.accountId === member.accountId).map((b) => b.id), finances.filter((f) => f.accountId === member.accountId).map((f) => f.id));
    await tx.delete(fiscalYears).where(eq(fiscalYears.id, yearId));
  });
}

/** Cashbooks and finance overviews of a year account are deleted only with the account (removeYearAccount). */
export async function isYearBound(accountId: number | null, year: number | null, reader: Reader = db): Promise<boolean> {
  if (accountId == null || year == null) return false;
  const rows = await reader.select({ id: fiscalYears.id }).from(fiscalYears).innerJoin(fiscalYearAccounts, eq(fiscalYearAccounts.fiscalYearId, fiscalYears.id))
    .where(and(eq(fiscalYears.year, year), eq(fiscalYearAccounts.accountId, accountId))).limit(1);
  return rows.length > 0;
}

/** Assigns an existing application board without year (Bestand) to an open year. */
export async function assignBoardToYear(user: User, boardId: number, yearId: number) {
  requireActiveAdmin(user);
  if (!validId(boardId) || !validId(yearId)) throw new FiscalYearError("Ungültige Auswahl.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    await lockOpenYear(tx, yearId);
    const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId))).for("update");
    if (!board?.isApplicationBoard || board.inventoryBoardId != null) throw new FiscalYearError("Nur Antragsboards können einem Haushaltsjahr zugeordnet werden.");
    if (board.fiscalYearId != null) throw new FiscalYearError("Dieses Antragsboard gehört bereits zu einem Haushaltsjahr.");
    if (board.closedAt) throw new FiscalYearError("Dieses Antragsboard ist gesperrt.");
    // Year boards belong to the system; former additional owners end.
    await tx.delete(boardOwners).where(eq(boardOwners.boardId, boardId));
    // A former default account outside the year's permitted accounts would keep feeding new
    // cards/plans with a disallowed account: it is cleared (the admin chooses a new one).
    const allowed = await boardAllowedAccountIds({ id: boardId, fiscalYearId: yearId }, tx);
    const defaultAccountId = board.defaultAccountId != null && allowed !== null && !allowed.includes(board.defaultAccountId) ? null : board.defaultAccountId;
    await tx.update(boards).set({ fiscalYearId: yearId, ownerId: await systemUserId(tx), defaultAccountId }).where(eq(boards.id, boardId));
  });
}

/** Validates the year of a newly created application board (inside its creation). */
export async function assertOpenYear(yearId: number, reader: Reader = db) {
  const [year] = await reader.select().from(fiscalYears).where(eq(fiscalYears.id, yearId));
  if (!year) throw new FiscalYearError("Das Haushaltsjahr ist nicht verfügbar.");
  if (year.archivedAt) throw new FiscalYearError("Das Haushaltsjahr ist archiviert und unveränderlich.");
  return year;
}

/** Accounts of the board's year; boards outside years may use every account. */
export async function yearAccountIds(board: Pick<Board, "fiscalYearId">, reader: Reader = db): Promise<number[] | null> {
  if (board.fiscalYearId == null) return null;
  return (await reader.select({ accountId: fiscalYearAccounts.accountId }).from(fiscalYearAccounts).where(eq(fiscalYearAccounts.fiscalYearId, board.fiscalYearId))).map(row => row.accountId);
}

/**
 * Accounts a board permits for new account assignments: its explicit selection, otherwise the
 * accounts of its fiscal year. null = unrestricted (no selection, no fiscal year); [] = nothing new.
 */
export async function boardAllowedAccountIds(board: Pick<Board, "id" | "fiscalYearId">, reader: Reader = db): Promise<number[] | null> {
  const selected = (await reader.select({ accountId: boardAccounts.accountId }).from(boardAccounts).where(eq(boardAccounts.boardId, board.id))).map(row => row.accountId);
  return selected.length ? selected : yearAccountIds(board, reader);
}

// ---------------------------------------------------------------------------
// Carry-over into the next year
// ---------------------------------------------------------------------------

/** Cards that are neither paid, expired nor rejected and can move to another year. */
export async function openCardsOfBoard(board: Board) {
  const finals = finalStatusIds(board);
  const rows = await db.select({ id: cards.id, number: cards.number, title: cards.title, statusId: cards.statusId, statusName: boardStatuses.name })
    .from(cards).innerJoin(boardStatuses, eq(boardStatuses.id, cards.statusId))
    .where(and(activeRows.cards, eq(cards.boardId, board.id))).orderBy(asc(boardStatuses.position), asc(cards.position), asc(cards.id));
  return rows.filter(row => !finals.includes(row.statusId));
}

/**
 * Moves selected open cards of a year's application board to an application board of
 * another open year. The card keeps its id, number, files, plans, history and bookings.
 * Returns hints about planned accounts that the target board does not allow.
 */
export async function transferCards(user: User, cardIds: number[], targetBoardId: number, targetStatusId: number) {
  requireActiveAdmin(user);
  const ids = [...new Set(cardIds)].sort((a, b) => a - b);
  if (!ids.length || ids.length > 500 || !ids.every(validId) || !validId(targetBoardId) || !validId(targetStatusId)) throw new FiscalYearError("Bitte Karten und Zielspalte auswählen.");
  return db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    // Gleiche Sperrreihenfolge wie lib/public-workflow.ts (advisory 0x5055 → boards → cards),
    // damit gleichzeitige öffentliche Status-Einreichungen und Jahresüberträge nicht kollidieren.
    for (const id of ids) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x5055}, ${id})`);
    }
    const [target] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, targetBoardId))).for("update");
    if (!target?.isApplicationBoard || target.fiscalYearId == null || target.closedAt) throw new FiscalYearError("Bitte ein offenes Antragsboard eines Haushaltsjahres als Ziel wählen.");
    const targetYear = await lockOpenYear(tx, target.fiscalYearId);
    const [status] = await tx.select().from(boardStatuses).where(and(activeRows.boardStatuses, eq(boardStatuses.id, targetStatusId), eq(boardStatuses.boardId, target.id)));
    if (!status) throw new FiscalYearError("Bitte eine Spalte des Zielboards wählen.");
    if (finalStatusIds(target).includes(status.id)) throw new FiscalYearError("Offene Karten können nicht direkt in eine Abschlussspalte übertragen werden.");
    const allowed = (await tx.select({ accountId: boardAccounts.accountId }).from(boardAccounts).where(eq(boardAccounts.boardId, target.id))).map(row => row.accountId);
    const hints: string[] = [];
    const [{ value: maxPosition }] = await tx.select({ value: max(cards.position) }).from(cards).where(and(eq(cards.boardId, target.id), eq(cards.statusId, status.id)));
    let position = (maxPosition ?? -1) + 1;
    for (const id of ids) {
      const [card] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, id))).for("update");
      if (!card) throw new FiscalYearError("Eine Karte ist nicht mehr verfügbar. Bitte neu laden.");
      if (status.isLockColumn && !card.lockedAt) throw new FiscalYearError(`Karte ${card.number ?? card.id} ist nicht gesperrt und kann nicht in eine Sperrspalte übertragen werden.`);
      const [source] = await tx.select().from(boards).where(eq(boards.id, card.boardId)).for("update");
      if (!source?.isApplicationBoard || source.fiscalYearId == null || source.closedAt || source.id === target.id) throw new FiscalYearError(`Karte ${card.number ?? card.id} liegt nicht auf einem offenen Antragsboard eines anderen Haushaltsjahres.`);
      const sourceYear = await lockOpenYear(tx, source.fiscalYearId);
      if (sourceYear.id === targetYear.id) throw new FiscalYearError("Bitte ein Antragsboard eines anderen Haushaltsjahres wählen.");
      if (finalStatusIds(source).includes(card.statusId)) throw new FiscalYearError(`Karte ${card.number ?? card.id} ist bereits abgeschlossen, verfallen, abgelehnt oder zurückgezogen.`);
      // Einträge im Datei-Papierkorb der Karte wandern mit auf das Zielboard, damit das alte Board
      // keinen Zugriff auf fremde Dateien behält und Wiederherstellungen weiter möglich bleiben.
      const trashedFiles = await tx.select({ id: trashEntries.id, state: trashEntries.state }).from(trashEntries)
        .where(and(eq(trashEntries.kind, "attachment"), inArray(trashEntries.state, ["trashed", "purging"]), sql`${trashEntries.context}->>'cardId' = ${String(card.id)}`))
        .orderBy(asc(trashEntries.id)).for("update");
      if (trashedFiles.some((entry) => entry.state === "purging")) throw new FiscalYearError(`Für Karte ${card.number ?? card.id} läuft gerade eine endgültige Dateilöschung. Bitte kurz warten.`);
      await tx.execute(sql`select set_config('orlina.year_transfer', ${String(card.id)}, true)`);
      await tx.update(cards).set({ boardId: target.id, statusId: status.id, position: position++, updatedAt: new Date() }).where(eq(cards.id, card.id));
      await tx.execute(sql`select set_config('orlina.year_transfer', '', true)`);
      if (trashedFiles.length) {
        await tx.update(trashEntries).set({ context: sql`jsonb_set(${trashEntries.context}, '{boardId}', to_jsonb(${target.id}::integer))` })
          .where(inArray(trashEntries.id, trashedFiles.map((entry) => entry.id)));
      }
      await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "status", detail: `In das Haushaltsjahr ${targetYear.year} übertragen: ${source.name} → ${target.name} (${status.name})` });
      const plan = await tx.execute<{ allocations: { accountId?: number | null }[] }>(sql`select allocations from card_budget_plans where card_id = ${card.id}`);
      const planned = (plan.rows[0]?.allocations ?? []).map(row => row.accountId).filter((value): value is number => value != null);
      if (allowed.length && planned.some(accountId => !allowed.includes(accountId))) hints.push(`Karte ${card.number ?? card.id}: Die Einplanung nutzt ein Konto, das auf „${target.name}“ nicht freigegeben ist.`);
    }
    return hints;
  });
}

type EntryRow = typeof cashbookEntries.$inferSelect;
function chainOf(entry: EntryRow, all: EntryRow[]) {
  const chain = new Map<number, EntryRow>([[entry.id, entry]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of all) {
      if (chain.has(row.id)) continue;
      if ((row.correctsId != null && chain.has(row.correctsId)) || [...chain.values()].some(item => item.correctsId === row.id)) { chain.set(row.id, row); grew = true; }
    }
  }
  return [...chain.values()];
}
const movable = (entry: EntryRow) => entry.state !== "posted" || entry.bookingDate == null;

/** Entries of a cashbook that still lack a booking date (incl. drafts/submitted), with title checks for the target. */
export async function movableEntries(sourceId: number, targetId: number | null) {
  const all = await db.select().from(cashbookEntries).where(and(activeRows.cashbookEntries, eq(cashbookEntries.cashbookId, sourceId))).orderBy(asc(cashbookEntries.id));
  const [target] = targetId ? await db.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, targetId))) : [];
  const titles = target ? new Set((await getCashbookBudgetTitles(target)).map(option => option.value)) : null;
  return all.filter(movable).map(entry => ({
    id: entry.id, state: entry.state, bookingNumber: entry.bookingNumber, number: entry.data.number, amount: entry.data.amount,
    budgetTitle: entry.data.budgetTitle, holder: entry.data.holder,
    blocked: chainOf(entry, all).some(item => !movable(item)),
    titleMissing: titles ? !titles.has(entry.data.budgetTitle) : false,
  }));
}

/**
 * Moves undated entries (with their correction chain and history) unchanged into the
 * next cashbook of the same account. Returns entries whose budget title is missing
 * from the target year's household plan.
 */
export async function moveCashbookEntries(user: User, entryIds: number[], targetCashbookId: number) {
  requireActiveAdmin(user);
  const ids = [...new Set(entryIds)];
  if (!ids.length || ids.length > 500 || !ids.every(validId) || !validId(targetCashbookId)) throw new FiscalYearError("Bitte Vorgänge und Ziel-Kassenbuch auswählen.");
  const result = await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const sysId = await systemUserId(tx);
    const [first] = await tx.select({ cashbookId: cashbookEntries.cashbookId }).from(cashbookEntries).where(eq(cashbookEntries.id, ids[0]));
    if (!first) throw new FiscalYearError("Ein Vorgang ist nicht mehr verfügbar. Bitte neu laden.");
    // Beide Kassenbücher in aufsteigender ID-Reihenfolge sperren (Deadlock-Schutz).
    const pairIds = [...new Set([first.cashbookId, targetCashbookId])].sort((a, b) => a - b);
    const lockedBooks = await tx.select().from(cashbooks).where(and(activeRows.cashbooks, inArray(cashbooks.id, pairIds))).orderBy(asc(cashbooks.id)).for("update");
    const target = lockedBooks.find((book) => book.id === targetCashbookId);
    const source = lockedBooks.find((book) => book.id === first.cashbookId);
    // Nur Kassenbücher, die der Admin selbst verwaltet (System-Kassenbücher der Haushaltsjahre oder eigene).
    const canManage = (book: typeof cashbooks.$inferSelect | undefined) => !!book && (book.ownerId === sysId || book.ownerId === user.id);
    if (!target || target.closedAt || target.accountId == null || !canManage(target)) throw new FiscalYearError("Bitte ein offenes Kassenbuch mit Konto als Ziel wählen.");
    if (!source || source.closedAt || source.accountId !== target.accountId || target.year <= source.year || !canManage(source)) throw new FiscalYearError("Vorgänge können nur in ein späteres, offenes Kassenbuch desselben Kontos verschoben werden.");
    if (await isAccountYearArchived(source.accountId, source.year, tx) || await isAccountYearArchived(target.accountId, target.year, tx)) throw new FiscalYearError("Das Ziel-Kassenbuch gehört zu einem archivierten Jahr.");
    const all = await tx.select().from(cashbookEntries).where(eq(cashbookEntries.cashbookId, source.id)).for("update");
    const moving = new Map<number, EntryRow>();
    for (const id of ids) {
      const entry = all.find(row => row.id === id);
      if (!entry) throw new FiscalYearError("Alle Vorgänge müssen aus demselben Kassenbuch stammen.");
      const chain = chainOf(entry, all);
      if (chain.some(item => !movable(item))) throw new FiscalYearError(`Vorgang ${entry.bookingNumber ?? entry.data.number} gehört zu einer Korrekturkette mit bereits datierter Buchung und muss im Jahr ${source.year} bleiben.`);
      for (const item of chain) moving.set(item.id, item);
    }
    const numbers = [...moving.values()].flatMap(item => item.bookingNumber ? [item.bookingNumber] : []);
    if (numbers.length) {
      const clash = await tx.select({ bookingNumber: cashbookEntries.bookingNumber }).from(cashbookEntries).where(and(eq(cashbookEntries.cashbookId, target.id), inArray(cashbookEntries.bookingNumber, numbers)));
      if (clash.length) throw new FiscalYearError(`Die Buchungsnummer ${clash[0].bookingNumber} ist im Ziel-Kassenbuch bereits vergeben.`);
    }
    for (const entry of moving.values()) {
      await tx.execute(sql`select set_config('orlina.year_move', ${String(entry.id)}, true)`);
      await tx.update(cashbookEntries).set({ cashbookId: target.id }).where(eq(cashbookEntries.id, entry.id));
      await tx.update(cashbookActivity).set({ cashbookId: target.id }).where(eq(cashbookActivity.entryId, entry.id));
      await tx.update(cashbookArchiveJobs).set({ cashbookId: target.id }).where(eq(cashbookArchiveJobs.entryId, entry.id));
      await tx.execute(sql`select set_config('orlina.year_move', '', true)`);
      // New revision: forms and in-flight actions prepared against the old book fail their revision check.
      await tx.update(cashbookEntries).set({ revision: sql`${cashbookEntries.revision} + 1` }).where(eq(cashbookEntries.id, entry.id));
      await cashbookActivityEntry(tx, user, target.id, entry.id, "year_move", { comment: `Aus „${source.name}“ (${source.year}) unverändert übernommen.`, before: { cashbookId: source.id }, after: { cashbookId: target.id } });
    }
    await cashbookActivityEntry(tx, user, source.id, null, "year_move", { comment: `${moving.size} Vorgang/Vorgänge in „${target.name}“ (${target.year}) verschoben: ${[...moving.values()].map(item => item.bookingNumber ?? item.data.number).join(", ")}` });
    return { target, moved: [...moving.values()] };
  });
  const titles = new Set((await getCashbookBudgetTitles(result.target)).map(option => option.value));
  return result.moved.filter(entry => !titles.has(entry.data.budgetTitle)).map(entry => `${entry.bookingNumber ?? entry.data.number}: Haushaltstitel ${entry.data.budgetTitle} (${formatCents(entry.data.amount)}) fehlt im Haushaltsplan ${result.target.year}.`);
}

// ---------------------------------------------------------------------------
// Closing and archive
// ---------------------------------------------------------------------------

async function boardBlockers(tx: Tx, board: Board) {
  const problems: string[] = [];
  const roleIssues = await boardRoleIssues(board, tx);
  if (roleIssues.length) problems.push(`Pflichtspalten fehlen: ${roleIssues.join(" ")}`);
  const finals = finalStatusIds(board);
  const open = await tx.select({ id: cards.id, number: cards.number, statusId: cards.statusId }).from(cards).where(and(isNull(cards.deletedAt), eq(cards.boardId, board.id)));
  const pending = open.filter(card => !finals.includes(card.statusId));
  if (pending.length) problems.push(`${pending.length} Karte(n) stehen nicht in „Zahlungen abgeschlossen“, „Verfallen“, „Abgelehnt“ oder „Zurückgezogen“: ${pending.slice(0, 10).map(card => card.number ?? `#${card.id}`).join(", ")}${pending.length > 10 ? " …" : ""}.`);
  const bin = await tx.select({ id: trashEntries.id }).from(trashEntries).where(and(inArray(trashEntries.kind, ["card", "attachment"]), inArray(trashEntries.state, ["trashed", "purging"]), sql`${trashEntries.context}->>'boardId' = ${String(board.id)}`)).limit(1);
  const trashedCards = await tx.select({ id: cards.id }).from(cards).where(and(eq(cards.boardId, board.id), isNotNull(cards.deletedAt))).limit(1);
  if (bin.length || trashedCards.length) problems.push("Im Papierkorb des Boards liegen noch Karten oder Dateien. Bitte wiederherstellen oder endgültig löschen.");
  const jobs = await tx.select({ id: nextcloudArchiveJobs.cardId }).from(nextcloudArchiveJobs).innerJoin(cards, eq(cards.id, nextcloudArchiveJobs.cardId)).where(eq(cards.boardId, board.id)).limit(1);
  if (jobs.length) problems.push("Für Karten dieses Boards laufen noch Nextcloud-Archivierungen.");
  return problems;
}

/** Namensräume der Sperr-Wartesperren (wie closed_resource_wait in Migration 0141). */
const CLOSE_BOARD_LOCK_NS = 0x4342;
const CLOSE_CASHBOOK_LOCK_NS = 0x434b;

export async function closeApplicationBoard(user: User, boardId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, CLOSE_WORD);
  if (!validId(boardId)) throw new FiscalYearError("Ungültiges Board.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, boardId))).for("update");
    if (!board?.isApplicationBoard || board.fiscalYearId == null) throw new FiscalYearError("Nur Antragsboards eines Haushaltsjahres können gesperrt werden.");
    if (board.closedAt) throw new FiscalYearError("Dieses Antragsboard ist bereits gesperrt.");
    await lockOpenYear(tx, board.fiscalYearId);
    // Wartet auf laufende Änderungen unter dem Board (geteilte Sperre im Trigger closed_parent).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${CLOSE_BOARD_LOCK_NS}, ${board.id})`);
    const problems = await boardBlockers(tx, board);
    if (problems.length) throw new FiscalYearError(`Das Antragsboard kann noch nicht gesperrt werden:\n${problems.join("\n")}`);
    await tx.update(boards).set({ closedAt: new Date(), closedBy: user.id }).where(eq(boards.id, board.id));
  });
}

async function yearOfAccount(tx: Tx, accountId: number | null, year: number) {
  if (accountId == null) return null;
  const [row] = await tx.select({ year: fiscalYears }).from(fiscalYears).innerJoin(fiscalYearAccounts, eq(fiscalYearAccounts.fiscalYearId, fiscalYears.id))
    .where(and(eq(fiscalYears.year, year), eq(fiscalYearAccounts.accountId, accountId))).for("update", { of: fiscalYears });
  return row?.year ?? null;
}

export async function closeCashbook(user: User, cashbookId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, CLOSE_WORD);
  if (!validId(cashbookId)) throw new FiscalYearError("Ungültiges Kassenbuch.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const [book] = await tx.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.id, cashbookId))).for("update");
    if (!book) throw new FiscalYearError("Das Kassenbuch ist nicht verfügbar.");
    if (book.closedAt) throw new FiscalYearError("Dieses Kassenbuch ist bereits gesperrt.");
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${CLOSE_CASHBOOK_LOCK_NS}, ${book.id})`);
    const year = await yearOfAccount(tx, book.accountId, book.year);
    if (!year) throw new FiscalYearError("Nur Kassenbücher eines Kontos in einem Haushaltsjahr können gesperrt werden.");
    if (year.archivedAt) throw new FiscalYearError("Das Haushaltsjahr ist archiviert.");
    const problems: string[] = [];
    const openBoards = await tx.select({ name: boards.name }).from(boards).where(and(activeRows.boards, eq(boards.fiscalYearId, year.id), isNull(boards.closedAt)));
    if (openBoards.length) problems.push(`Zuerst alle Antragsboards des Jahres sperren: ${openBoards.map(row => row.name).join(", ")}.`);
    const entries = await tx.select().from(cashbookEntries).where(eq(cashbookEntries.cashbookId, book.id));
    const drafts = entries.filter(entry => entry.state !== "posted");
    if (drafts.length) problems.push(`${drafts.length} Vorgang/Vorgänge sind noch Entwurf oder zur Unterschrift vorgelegt.`);
    const undated = entries.filter(entry => entry.state === "posted" && entry.bookingDate == null);
    if (undated.length) problems.push(`${undated.length} Buchung(en) haben noch keinen Buchungstag: ${undated.slice(0, 10).map(entry => entry.bookingNumber ?? entry.data.number).join(", ")}. Buchungstag eintragen oder ins nächste Jahr verschieben.`);
    const ids = entries.map(entry => entry.id);
    if (ids.length) {
      const documents = await tx.select({ id: cashbookDocumentJobs.entryId }).from(cashbookDocumentJobs).where(and(inArray(cashbookDocumentJobs.entryId, ids), sql`${cashbookDocumentJobs.completedRevision} < ${cashbookDocumentJobs.revision}`)).limit(1);
      if (documents.length) problems.push("Buchungsbelege werden noch erzeugt. Bitte kurz warten.");
    }
    const archive = await tx.select({ id: cashbookArchiveJobs.entryId }).from(cashbookArchiveJobs).where(and(eq(cashbookArchiveJobs.cashbookId, book.id), isNull(cashbookArchiveJobs.archivedAt))).limit(1);
    if (archive.length) problems.push("Nextcloud-Archivierungen dieses Kassenbuchs sind noch nicht abgeschlossen.");
    if (problems.length) throw new FiscalYearError(`Das Kassenbuch kann noch nicht gesperrt werden:\n${problems.join("\n")}`);
    await cashbookActivityEntry(tx, user, book.id, null, "closed", { comment: `Kassenbuch für das Haushaltsjahr ${book.year} gesperrt.` });
    await tx.update(cashbooks).set({ closedAt: new Date(), closedBy: user.id }).where(eq(cashbooks.id, book.id));
  });
}

/** Titles whose live and actual expenses differ (they must be equal before closing). */
export function forecastDifferences(live: ExpenseView, actual: ExpenseView) {
  const flatten = (view: ExpenseView) => {
    const map = new Map<string, number>();
    for (const row of view.rows) { if (row.haushaltstitel) map.set(row.haushaltstitel, row.spent); for (const child of row.children) if (child.haushaltstitel) map.set(child.haushaltstitel, child.spent); }
    for (const row of view.unmatched) map.set(row.title, row.spent);
    return map;
  };
  const a = flatten(live), b = flatten(actual);
  return [...new Set([...a.keys(), ...b.keys()])].sort().flatMap(title => (a.get(title) ?? 0) === (b.get(title) ?? 0) ? [] : [{ title, live: a.get(title) ?? 0, actual: b.get(title) ?? 0 }]);
}

export async function closeFinanceBoard(user: User, financeBoardId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, CLOSE_WORD);
  if (!validId(financeBoardId)) throw new FiscalYearError("Ungültige Finanzübersicht.");
  const [fb] = await db.select().from(financeBoards).where(and(activeRows.financeBoards, eq(financeBoards.id, financeBoardId)));
  if (!fb) throw new FiscalYearError("Die Finanzübersicht ist nicht verfügbar.");
  if (fb.closedAt) throw new FiscalYearError("Diese Finanzübersicht ist bereits gesperrt.");
  // `loadFinanceData` liest über eigene Pool-Verbindungen, während diese Transaktion ihre
  // Verbindung hält. Je Prozess höchstens ein Sperrvorgang gleichzeitig, damit parallele
  // Aufrufe den Pool nicht gegenseitig erschöpfen. Die Lesevorgänge blockieren nicht
  // (MVCC); die Sperren unten halten konkurrierende Schreiber bis zum Abschluss an.
  const previous = financeCloseQueue;
  let release!: () => void;
  financeCloseQueue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  try {
    await closeFinanceBoardLocked(user, fb);
  } finally {
    release();
  }
}

let financeCloseQueue: Promise<void> = Promise.resolve();

async function closeFinanceBoardLocked(user: User, fb: typeof financeBoards.$inferSelect) {
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    const [locked] = await tx.select().from(financeBoards).where(and(activeRows.financeBoards, eq(financeBoards.id, fb.id))).for("update");
    if (!locked || locked.closedAt) throw new FiscalYearError("Die Finanzübersicht wurde zwischenzeitlich geändert. Bitte neu laden.");
    const year = locked.year == null ? null : await yearOfAccount(tx, locked.accountId, locked.year);
    if (!year) throw new FiscalYearError("Nur Finanzübersichten eines Kontos in einem Haushaltsjahr können gesperrt werden.");
    if (year.archivedAt) throw new FiscalYearError("Das Haushaltsjahr ist archiviert.");
    const accountIds = (await tx.select({ accountId: fiscalYearAccounts.accountId }).from(fiscalYearAccounts).where(eq(fiscalYearAccounts.fiscalYearId, year.id))).map(row => row.accountId);
    const openBooks = accountIds.length ? await tx.select({ name: cashbooks.name }).from(cashbooks).where(and(activeRows.cashbooks, inArray(cashbooks.accountId, accountIds), eq(cashbooks.year, year.year), isNull(cashbooks.closedAt))) : [];
    const openYearBoards = await tx.select({ name: boards.name }).from(boards).where(and(activeRows.boards, eq(boards.fiscalYearId, year.id), isNull(boards.closedAt)));
    // Serialize every remaining writer of the comparison before computing it: postings and
    // corrections in the account's cashbooks (any year) and plans/positions on ALL still-open
    // non-inventory boards contributing to accountFinanceProjection (application boards without year,
    // non-application boards with legacy/position rows, boards of this year, and legacy sources).
    if (locked.accountId != null) await tx.select({ id: cashbooks.id }).from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.accountId, locked.accountId))).orderBy(asc(cashbooks.id)).for("share");
    const sourceIds = (await tx.select({ boardId: financeBoardSources.boardId }).from(financeBoardSources).where(eq(financeBoardSources.financeBoardId, locked.id))).map(row => row.boardId);
    await tx
      .select({ id: boards.id })
      .from(boards)
      .where(
        and(
          activeRows.boards,
          isNull(boards.inventoryBoardId),
          isNull(boards.closedAt),
          or(
            isNull(boards.fiscalYearId),
            eq(boards.fiscalYearId, year.id),
            ...(sourceIds.length ? [inArray(boards.id, sourceIds)] : []),
          ),
        ),
      )
      .orderBy(asc(boards.id))
      .for("update");
    const data = await loadFinanceData(locked);
    const differences = forecastDifferences(data.live, data.actual);
    const problems: string[] = [];
    if (openYearBoards.length) problems.push(`Zuerst alle Antragsboards des Jahres sperren: ${openYearBoards.map(row => row.name).join(", ")}.`);
    if (openBooks.length) problems.push(`Zuerst alle Kassenbücher des Jahres sperren: ${openBooks.map(row => row.name).join(", ")}.`);
    if (differences.length) problems.push(`Live- und tatsächliche Ausgaben weichen noch ab, es gibt also offene Einplanungen oder Fehler:\n${differences.map(row => `HT ${row.title}: live ${formatCents(row.live)}, tatsächlich ${formatCents(row.actual)}`).join("\n")}`);
    if (problems.length) throw new FiscalYearError(`Die Finanzübersicht kann noch nicht gesperrt werden:\n${problems.join("\n")}`);
    await tx.update(financeBoards).set({ closedAt: new Date(), closedBy: user.id }).where(eq(financeBoards.id, fb.id));
  });
}

export async function archiveFiscalYear(user: User, yearId: number, confirmation: unknown) {
  requireActiveAdmin(user); requireWord(confirmation, ARCHIVE_WORD);
  if (!validId(yearId)) throw new FiscalYearError("Ungültiges Haushaltsjahr.");
  await db.transaction(async tx => {
    await lockLiveAdmin(tx, user);
    await lockOpenYear(tx, yearId);
    const overview = await fiscalYearOverview(yearId, tx);
    if (!overview) throw new FiscalYearError("Das Haushaltsjahr ist nicht verfügbar.");
    const open = [
      ...overview.boards.filter(row => !row.closedAt).map(row => `Antragsboard „${row.name}“`),
      ...overview.accounts.flatMap(row => [row.cashbook && !row.cashbook.closedAt ? `Kassenbuch „${row.cashbook.name}“` : null, row.financeBoard && !row.financeBoard.closedAt ? `Finanzübersicht „${row.financeBoard.name}“` : null]).filter((value): value is string => !!value),
    ];
    if (open.length) throw new FiscalYearError(`Das Jahr kann erst archiviert werden, wenn alles gesperrt ist. Noch offen: ${open.join(", ")}.`);
    await tx.update(fiscalYears).set({ archivedAt: new Date(), archivedBy: user.id }).where(eq(fiscalYears.id, yearId));
  });
}

// ---------------------------------------------------------------------------
// Archive grants (read-only, whole archive)
// ---------------------------------------------------------------------------

export async function archiveGrants() {
  return db.select({ id: archiveAccess.id, userId: archiveAccess.userId, groupId: archiveAccess.groupId, userName: users.name, username: users.username, groupName: groups.name })
    .from(archiveAccess).leftJoin(users, eq(users.id, archiveAccess.userId)).leftJoin(groups, eq(groups.id, archiveAccess.groupId))
    .where(or(isNull(archiveAccess.groupId), activeRows.groups))
    .orderBy(asc(archiveAccess.id));
}

export async function grantArchiveAccess(user: User, kind: "user" | "group", subjectId: number) {
  requireActiveAdmin(user);
  if (!validId(subjectId) || !["user", "group"].includes(kind)) throw new FiscalYearError("Ungültige Freigabe.");
  await db.transaction(async (tx) => {
    await lockLiveAdmin(tx, user);
    if (kind === "user") {
      const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, subjectId), eq(users.isActive, true), eq(users.isSystem, false))).for("share");
      if (!target) throw new FiscalYearError("Bitte eine aktive Person auswählen.");
      await tx.insert(archiveAccess).values({ userId: subjectId }).onConflictDoNothing();
    } else {
      const [target] = await tx.select({ id: groups.id }).from(groups).where(and(activeRows.groups, eq(groups.id, subjectId))).for("share");
      if (!target) throw new FiscalYearError("Bitte eine vorhandene Gruppe auswählen.");
      await tx.insert(archiveAccess).values({ groupId: subjectId }).onConflictDoNothing();
    }
  });
}

export async function revokeArchiveAccess(user: User, grantId: number) {
  requireActiveAdmin(user);
  if (!validId(grantId)) throw new FiscalYearError("Ungültige Freigabe.");
  await db.transaction(async (tx) => {
    await lockLiveAdmin(tx, user);
    await tx.delete(archiveAccess).where(eq(archiveAccess.id, grantId));
  });
}
