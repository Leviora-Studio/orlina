// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { reportErrorMessage } from "@/lib/reports/errors";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { validatePlannedBudgetTitles } from "./budget-title-catalog";
import { cardPlanYear } from "./finance-accounts";
import { boardAllowedAccountIds } from "./fiscal-years";
import { eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cards, accounts, cardBudgetPlans, cardBudgetPlanCorrections, cardActivity, type User } from "@/lib/db/schema";
import { lockLiveBoardWriter } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { BudgetPlanError, parseBudgetPlan, type BudgetPlanAllocation } from "./card-budget-plan";
import { CardFrozenError } from "./card-freeze";
import { sanitizeMultiLine } from "./text";
import { formatCents } from "./money";
import { currentVersion, versionItems } from "./application-portal/versions";
import { allocationsByItem, inheritFlatDavon, normalizeItemAllocations } from "./application-portal/item-plan";
import { resolveDavonLabels } from "./application-portal/item-plan-db";

/** `explicitItems`: Die Weboberfläche sendet Positionsbezüge vollständig; REST/MCP kennen sie nicht und erben sie (siehe normalizeItemAllocations). */
export type BudgetPlanWriteOptions = { confirmAccountChange?:boolean; correction?: {reason:string;confirmation:string}; explicitItems?: boolean };
/** REST/MCP only (not client-settable): rows cannot express davon positions, which are inherited from the stored plan. */
export type BudgetPlanWriteContext = { fromApi?: boolean; expectedBoardId?: number };

/**
 * Accounts outside the board's selection stay permitted only as often as they already occur in
 * the stored plan (multiset): a grandfathered row cannot be multiplied into further rows.
 */
export function withinGrandfathered(rows: Pick<BudgetPlanAllocation,"accountId">[], before: Pick<BudgetPlanAllocation,"accountId">[], allowed: number[]): boolean {
  const left = new Map<number, number>();
  for (const old of before) if (old.accountId != null && !allowed.includes(old.accountId)) left.set(old.accountId, (left.get(old.accountId) ?? 0) + 1);
  for (const row of rows) {
    if (row.accountId != null && allowed.includes(row.accountId)) continue;
    const count = row.accountId == null ? 0 : left.get(row.accountId) ?? 0;
    if (count < 1) return false;
    left.set(row.accountId!, count - 1);
  }
  return true;
}

/** All planning writes, including append-only corrections, serialize on the card. */
export async function writeBudgetPlan(user: User, cardId: number, revision: number, input: unknown, options:BudgetPlanWriteOptions = {}, context:BudgetPlanWriteContext = {}) {
  if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647 || !Number.isSafeInteger(revision) || revision < 0) throw new BudgetPlanError("Ungültige Einplanung.");
  return db.transaction(async tx => {
    const [source] = await tx.select({ board: boards }).from(cards).innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId))).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    // REST/MCP: boardbeschränkte Freigaben gelten nur für das geprüfte Board.
    if (!source || context.expectedBoardId != null && source.board.id !== context.expectedBoardId) throw new BudgetPlanError("Karte nicht verfügbar.");
    // Person und Board unter Sperre live (FOR SHARE): Deaktivierung, Herabstufung oder entzogene
    // Freigabe nach der Prüfung des Aufrufs verhindern das Speichern.
    const live = await lockLiveBoardWriter(tx, user.id, source.board.id, context.expectedBoardId, context.fromApi ? undefined : user.sessionVersion);
    const board = live?.board;
    if (!live || !board?.isApplicationBoard || board.inventoryBoardId != null) throw new BudgetPlanError("Zum Einplanen ist Schreibzugriff auf ein aktives Antragsboard erforderlich.");
    const [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id,cardId))).for("update");
    if (!card || card.boardId !== board.id) throw new BudgetPlanError("Karte wurde geändert. Bitte neu laden.");
    const reason = typeof options.correction?.reason === "string" ? sanitizeMultiLine(options.correction.reason).trim() : "";
    if (card.lockedAt && !options.correction) throw new CardFrozenError();
    if (options.correction && (!card.lockedAt || options.correction.confirmation !== "BESTÄTIGEN" || !reason || reason.length>4000)) throw new BudgetPlanError("Korrektureinträge erfordern eine gesperrte Karte, eine Begründung und die Eingabe BESTÄTIGEN.");
    const [current] = await tx.select().from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, cardId)));
    if ((current?.revision ?? 0) !== revision) throw new BudgetPlanError("Die Einplanung wurde zwischenzeitlich geändert. Bitte neu laden; dein Entwurf bleibt erhalten.");
    // Das Kartenkonto dient nur als Vorgabe, wenn das Feld „Konto“ am Board sichtbar ist (sonst verriete
    // die Antwort bzw. der Verlauf den ausgeblendeten Wert).
    const defaultAccountId = board.defaultAccountId ?? (board.legacyFinanceFields && (await getVisibleFieldKeys(board.id, tx)).has("account") ? card.accountId : null);
    const before = current?.allocations ?? [];
    // Portal-Anträge: Positionszeilen beziehen sich auf die aktuelle Fassung, ihr Betrag folgt der Position.
    const version = await currentVersion(cardId, tx);
    const items = version ? await versionItems(version.id, tx) : [];
    const normalized = normalizeItemAllocations(parseBudgetPlan(input,defaultAccountId), items, before, options.explicitItems === true);
    const allocations = context.fromApi ? inheritFlatDavon(normalized, before) : normalized;
    const accountIds = [...new Set(allocations.flatMap(row=>row.accountId ? [row.accountId] : []))];
    const accountOptions = accountIds.length ? await tx.select().from(accounts).where(trashAnd(activeRows.accounts, inArray(accounts.id,accountIds))) : [];
    // Boards may restrict planning to selected accounts; already stored accounts stay permitted.
    // Without an explicit board selection, boards of a fiscal year allow that year's accounts.
    // null = unrestricted (no selection, no fiscal year); [] = fiscal year without accounts (nothing new allowed).
    // Einheitliche Meldung für fehlende und nicht freigegebene Konten (kein globales Konten-Orakel).
    const allowed = await boardAllowedAccountIds(board, tx);
    const hasInvalidAccount = allocations.some(row=>!row.accountId || !accountOptions.some(account=>account.id===row.accountId));
    if (hasInvalidAccount || (allowed !== null && !withinGrandfathered(allocations, before, allowed))) {
      throw new BudgetPlanError("Bitte in jeder Zeile ein vorhandenes Konto wählen, das für dieses Antragsboard freigegeben ist.");
    }
    const beforeByItem = allocationsByItem(before), beforeFlat = before.filter(row => row.itemId == null), flat = allocations.filter(row => row.itemId == null);
    const accountChanged = allocations.some(row=>row.accountId !== ((row.itemId != null ? beforeByItem.get(row.itemId)?.accountId : beforeFlat[flat.indexOf(row)]?.accountId) ?? defaultAccountId));
    if (accountChanged && options.confirmAccountChange !== true) throw new BudgetPlanError("Bitte den Wechsel des Kontos ausdrücklich bestätigen.");
    // Inhaltlicher Vergleich (gespeichertes JSONB ordnet Schlüssel anders als die Eingabe).
    const signature = (rows:BudgetPlanAllocation[]) => JSON.stringify(rows.map(row=>[row.amount,row.budgetTitle,row.accountId ?? null,row.itemId ?? null,row.davonId ?? null]));
    if (signature(allocations)===signature(before)) throw new BudgetPlanError("Bitte mindestens einen Betrag, ein Konto oder einen Haushaltstitel ändern.");
    try { await validatePlannedBudgetTitles(tx, allocations, before, await cardPlanYear(cardId, tx)); }
    catch (error) { throw new BudgetPlanError(reportErrorMessage(error, "Bitte den Haushaltstitel prüfen.", "budget-plan-titles")); }
    const nextRevision = revision + 1;
    if (card.lockedAt) await tx.insert(cardBudgetPlanCorrections).values({cardId,revision:nextRevision,beforeAllocations:before,afterAllocations:allocations,reason,userId:live.user.id});
    if (current) await tx.update(cardBudgetPlans).set({allocations,revision:nextRevision}).where(eq(cardBudgetPlans.cardId,cardId));
    else await tx.insert(cardBudgetPlans).values({cardId,allocations,revision:nextRevision});
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, cardId));
    const accountNames = await tx.select().from(accounts).where(activeRows.accounts);
    const davonNames = await resolveDavonLabels([...before, ...allocations].map(row => row.davonId), tx);
    const itemLabel = (row:BudgetPlanAllocation) => { if (row.itemId == null) return ""; const item = items.find(entry => entry.id === row.itemId); return item ? ` · Position ${item.position + 1}: ${item.label}` : " · Position einer früheren Fassung"; };
    const davonSuffix = (row:BudgetPlanAllocation) => row.davonId != null ? ` (${davonNames[row.davonId] ?? `davon #${row.davonId}`})` : "";
    const describe = (rows:BudgetPlanAllocation[])=> rows.length ? rows.map((row,index)=>`${index+1}. ${formatCents(row.amount)} · Konto ${accountNames.find(a=>a.id===row.accountId)?.name ?? "nicht angegeben"} · HT ${row.budgetTitle}${davonSuffix(row)}${itemLabel(row)}`).join("\n") : "Keine Einplanung";
    await tx.insert(cardActivity).values({ cardId, userId: live.user.id, type: card.lockedAt ? "budget_plan_correction" : "budget_plan", detail: `${card.lockedAt ? "Korrektureintrag" : "Haushaltstitel-Einplanung aktualisiert"}${reason ? `\nBegründung: ${reason}` : ""}\nVorher:\n${describe(before)}\nNachher:\n${describe(allocations)}` });
    return nextRevision;
  });
}
