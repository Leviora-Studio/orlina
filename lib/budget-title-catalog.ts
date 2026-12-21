// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, financeBoards, financePlanItems } from "@/lib/db/schema";
import { accountCatalogFinanceBoardId, cashbookCatalogFinanceBoardId } from "@/lib/finance-accounts";
import { davonLabel } from "@/lib/finance-plan";
export type BudgetDavonOption = { id: number; label: string };
export type BudgetTitleOption = { value: string; label: string; davon?: BudgetDavonOption[] };
export type AccountBudgetCatalogs = Record<string, BudgetTitleOption[]>;
type Reader = Pick<typeof db, "select">;

/** Codes/names of one side of the plan (expenses by default; incomes for cashbook income bookings). Only codes/names (and davon sub-entries when a title has multiple), never plan amounts or finance access grants. */
export async function getFinanceBudgetTitles(financeBoardId: number | null, reader: Reader = db, lock = false, kind: "expense" | "income" = "expense"): Promise<BudgetTitleOption[]> {
  if (financeBoardId == null) return [];
  const query = reader.select({ id: financePlanItems.id, parentId: financePlanItems.parentId, code: financePlanItems.haushaltstitel, title: financePlanItems.title }).from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, and(eq(financePlanItems.financeBoardId, financeBoardId), eq(financePlanItems.kind, kind)))).orderBy(asc(financePlanItems.position), asc(financePlanItems.id));
  const rows = await (lock ? query.for("share") : query);
  const topCodeById = new Map<number, string>();
  const titles = new Map<string, Set<string>>();
  const davonByCode = new Map<string, BudgetDavonOption[]>();
  for (const row of rows) {
    if (row.parentId == null && row.code.trim()) topCodeById.set(row.id, row.code);
  }
  for (const row of rows) {
    if (row.parentId != null) {
      const parentCode = topCodeById.get(row.parentId);
      if (parentCode) {
        const list = davonByCode.get(parentCode) ?? [];
        list.push({ id: row.id, label: davonLabel(row.title) });
        davonByCode.set(parentCode, list);
      }
    }
    if (!row.code.trim()) continue;
    const names = titles.get(row.code) ?? new Set<string>();
    if (row.title.trim()) names.add(row.title.trim());
    titles.set(row.code, names);
  }
  return [...titles].map(([value, names]) => {
    const davon = davonByCode.get(value);
    return {
      value,
      label: names.size ? `${value} — ${[...names].join(" / ")}` : value,
      ...(davon && davon.length > 1 ? { davon } : {}),
    };
  });
}
/** Catalog per account for a plan year: the account's finance overview of that year, else its former catalog setting. */
export async function getAccountBudgetCatalogs(year: number): Promise<AccountBudgetCatalogs> {
  const rows = await db.select({ id: accounts.id, financeBoardId: accounts.financeBoardId }).from(accounts).where(activeRows.accounts);
  const catalogs = new Map<number, BudgetTitleOption[]>();
  const result: AccountBudgetCatalogs = {};
  for (const row of rows) {
    const financeId = await accountCatalogFinanceBoardId(row, year);
    if (financeId != null && !catalogs.has(financeId)) catalogs.set(financeId, await getFinanceBudgetTitles(financeId));
    result[String(row.id)] = financeId == null ? [] : catalogs.get(financeId)!;
  }
  return result;
}

/** Called inside the writer transaction; retain existing pairs without rewriting history. */
export async function validatePlannedBudgetTitles(reader: Reader, rows: { accountId?: number | null; budgetTitle: string; davonId?: number | null }[], previous: { accountId?: number | null; budgetTitle: string; davonId?: number | null }[], year: number) {
  const ids = [...new Set(rows.flatMap(row => row.accountId ? [row.accountId] : []))];
  const accountRows = ids.length ? await reader.select().from(accounts).where(trashAnd(activeRows.accounts, inArray(accounts.id, ids))).for("share") : [];
  const sources: (typeof accountRows[number])[] = [];
  for (const account of accountRows) sources.push({ ...account, financeBoardId: await accountCatalogFinanceBoardId(account, year, reader, true) });
  const catalogs = new Map<number, BudgetTitleOption[]>();
  // Coordinate against deletion of the selected finance board and its plan entries.
  const financeIds = [...new Set(sources.flatMap(row => row.financeBoardId ? [row.financeBoardId] : []))].sort((a,b) => a-b);
  if (financeIds.length) await reader.select({ id: financeBoards.id }).from(financeBoards).where(trashAnd(activeRows.financeBoards, inArray(financeBoards.id, financeIds))).orderBy(asc(financeBoards.id)).for("share");
  for (const source of sources) if (source.financeBoardId != null && !catalogs.has(source.financeBoardId)) catalogs.set(source.financeBoardId, await getFinanceBudgetTitles(source.financeBoardId, reader, true));
  const historical = new Map<string,number>();
  const key = (row:{accountId?:number|null;budgetTitle:string;davonId?:number|null}) => JSON.stringify([row.accountId??null,row.budgetTitle,row.davonId??null]);
  for (const old of previous) historical.set(key(old),(historical.get(key(old))??0)+1);
  for (const row of rows) {
    const source = sources.find(source => source.id === row.accountId);
    const option = source?.financeBoardId ? catalogs.get(source.financeBoardId)?.find(entry => entry.value === row.budgetTitle) : undefined;
    const davonValid = row.davonId == null || !!option?.davon?.some(entry => entry.id === row.davonId);
    if (option && davonValid) continue;
    const retained=historical.get(key(row))??0;
    if(retained>0){historical.set(key(row),retained-1);continue;}
    if (!source?.financeBoardId) throw new Error(`Für das ausgewählte Konto gibt es keine Finanzübersicht für ${year}. Bitte eine Finanzübersicht für dieses Konto und Jahr anlegen oder die Sitzung des Antrags prüfen.`);
    if (!option) throw new Error("Bitte einen Haushaltstitel aus dem aktuellen Haushaltsplan des ausgewählten Kontos wählen.");
    throw new Error("Bitte eine gültige davon-Position aus dem aktuellen Haushaltsplan des ausgewählten Kontos wählen.");
  }
}
type CatalogBook = { accountId: number | null; year: number; financeBoardId: number | null };
/** Selectable titles of a cashbook (see cashbookCatalogFinanceBoardId). */
export async function getCashbookBudgetTitles(book: CatalogBook, kind: "expense" | "income" = "expense"): Promise<BudgetTitleOption[]> {
  return getFinanceBudgetTitles(await cashbookCatalogFinanceBoardId(book), db, false, kind);
}
export async function validateCashbookBudgetTitle(reader: Reader, book: CatalogBook, value: string, previous?: string, kind: "expense" | "income" = "expense") {
  if (value === previous) return;
  const financeBoardId = await cashbookCatalogFinanceBoardId(book, reader, true);
  if (financeBoardId == null) throw new Error(book.accountId != null ? `Für das Konto dieses Kassenbuchs gibt es keine Finanzübersicht für ${book.year}. Bitte zuerst eine anlegen.` : "Bitte in den Kassenbuch-Einstellungen ein Finanzboard für die Haushaltstitel zuordnen.");
  if (!(await getFinanceBudgetTitles(financeBoardId, reader, true, kind)).some(option => option.value === value)) throw new Error(kind === "income" ? "Bitte einen Einnahmetitel aus dem aktuellen Haushaltsplan des Kassenbuchs wählen." : "Bitte einen Haushaltstitel aus dem aktuellen Haushaltsplan des Kassenbuchs wählen.");
}
