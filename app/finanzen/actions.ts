// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";


import { parseAccessLevel } from "@/lib/access-level";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, boardStatuses, financeBoards, financeBoardAccess, financeBoardAccounts, financeBoardExpenseAccounts, financeBoardSources, financePlanItems, groups, userFinanceBoardOrder, users } from "@/lib/db/schema";
import { requireAdmin, requireUser } from "@/lib/auth";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { normalizeOrderIds } from "@/lib/board-order";
import { canEditFinanceBoard, getAccessibleFinanceBoards, getFinanceBoardById, requireFinanceManage, requireFinanceWrite, resolveSourceBoards } from "@/lib/finance";
import { isDbId } from "@/lib/db-id";
import { sanitizeMultiLine, sanitizeSingleLine, stripControlChars } from "@/lib/text";
import { isFiscalYearArchived } from "@/lib/archive-access";
import { parseEuroToCents } from "@/lib/money";
import { canCarryYearEndReserve, davonSum, davonSumWithinLimit, parseYearEndReserveInput } from "@/lib/finance-plan";

export type State = { error?: string; success?: string };

function rev(id: number) {
  revalidatePath(`/finanzen/${id}/plan`);
  revalidatePath(`/finanzen/${id}`);
  revalidatePath(`/finanzen/${id}/einstellungen`);
}

/** Drizzle-Transaktionstyp (für Helfer, die innerhalb einer TX arbeiten). */


/** Persönliche Reihenfolge der Finanzübersichten speichern (nur zugängliche). */
export async function reorderFinanceBoardsAction(
  orderedIds: number[],
): Promise<void> {
  const user = await requireUser();
  const accessible = new Set(
    (await getAccessibleFinanceBoards(user)).map((b) => b.id),
  );
  const valid = normalizeOrderIds(orderedIds).filter((id) => accessible.has(id));
  if (!valid.length) return;
  await db.transaction(async (tx) => {
    for (let i = 0; i < valid.length; i++) {
      await tx
        .insert(userFinanceBoardOrder)
        .values({ userId: user.id, financeBoardId: valid[i], position: i })
        .onConflictDoUpdate({
          target: [
            userFinanceBoardOrder.userId,
            userFinanceBoardOrder.financeBoardId,
          ],
          set: { position: i },
        });
    }
  });
  revalidatePath("/finanzen");
}


export async function renameFinanceBoardAction(
  id: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireFinanceManage(id);
  const name = sanitizeSingleLine(formData.get("name"));
  if (!name) return { error: "Name erforderlich." };
  const description = sanitizeMultiLine(formData.get("description")).slice(0, 500) || null;
  await db
    .update(financeBoards)
    .set({ name: name.slice(0, 120), description })
    .where(eq(financeBoards.id, id));
  rev(id);
  return { success: "Gespeichert." };
}

export async function deleteFinanceBoardAdminAction(id: number, confirmation?: unknown, financeName?: unknown): Promise<{ error?: string } | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "finance", id, confirmation, { financeName }); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/finanzboards"); revalidatePath("/finanzen", "layout");
}

/** Betroffenes Konto hinzufügen (n:m) — mehrere Konten je Finanzboard möglich. */
export async function addFinanceAccountAction(
  id: number,
  formData: FormData,
): Promise<void> {
  await requireFinanceManage(id);
  const accountId = Number(formData.get("accountId"));
  if (!isDbId(accountId)) return;
  const [acc] = await db
    .select({ id: accounts.id })
    .from(accounts)
    .where(trashAnd(activeRows.accounts, eq(accounts.id, accountId)))
    .limit(1);
  if (!acc) return; // ungültige accountId (manipuliert) → No-op statt FK-500
  await db
    .insert(financeBoardAccounts)
    .values({ financeBoardId: id, accountId })
    .onConflictDoNothing();
  rev(id);
}

export async function removeFinanceAccountAction(
  id: number,
  accountId: number,
): Promise<void> {
  await requireFinanceManage(id);
  if (!isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    await tx
      .delete(financeBoardAccounts)
      .where(
        and(
          eq(financeBoardAccounts.financeBoardId, id),
          eq(financeBoardAccounts.accountId, accountId),
        ),
      );
    // Aus Antragsübersicht entfernt → auch aus dem Ausgaben-Override entfernen
    // (Override ist stets eine Teilmenge der betroffenen Konten).
    await tx
      .delete(financeBoardExpenseAccounts)
      .where(
        and(
          eq(financeBoardExpenseAccounts.financeBoardId, id),
          eq(financeBoardExpenseAccounts.accountId, accountId),
        ),
      );
  });
  rev(id);
}

/**
 * Konto für die Ausgaben-Berechnung (Live & Tatsächlich) hinzufügen — nur
 * Konten, die bereits betroffene Konten sind (Teilmenge). Leer = alle.
 */
export async function addFinanceExpenseAccountAction(
  id: number,
  formData: FormData,
): Promise<void> {
  await requireFinanceManage(id);
  const accountId = Number(formData.get("accountId"));
  if (!isDbId(accountId)) return;
  const [belongs] = await db
    .select({ accountId: financeBoardAccounts.accountId })
    .from(financeBoardAccounts)
    .where(
      and(
        eq(financeBoardAccounts.financeBoardId, id),
        eq(financeBoardAccounts.accountId, accountId),
      ),
    )
    .limit(1);
  if (!belongs) return; // kein betroffenes Konto → No-op
  await db
    .insert(financeBoardExpenseAccounts)
    .values({ financeBoardId: id, accountId })
    .onConflictDoNothing();
  rev(id);
}

export async function removeFinanceExpenseAccountAction(
  id: number,
  accountId: number,
): Promise<void> {
  await requireFinanceManage(id);
  if (!isDbId(accountId)) return;
  await db
    .delete(financeBoardExpenseAccounts)
    .where(
      and(
        eq(financeBoardExpenseAccounts.financeBoardId, id),
        eq(financeBoardExpenseAccounts.accountId, accountId),
      ),
    );
  rev(id);
}

export async function addFinanceSourceAction(
  id: number,
  formData: FormData,
): Promise<void> {
  const { user, fb } = await requireFinanceManage(id);
  const boardId = Number(formData.get("boardId"));
  if (!isDbId(boardId)) return;
  const board = await getBoardById(boardId);
  if (!board || !(await canAccessBoard(user, board))) return; // nur eigene Boards
  // Archivierte Antragsboards sind Archivinhalt und keine Quelle offener Übersichten.
  if (await isFiscalYearArchived(board.fiscalYearId)) throw new Error("Antragsboards archivierter Haushaltsjahre können nicht als Quelle verwendet werden.");
  const accountId = Number(formData.get("accountId")) || null;
  if (accountId !== null && !isDbId(accountId)) return;
  if (fb.cashbookId && (!board.isApplicationBoard || !accountId)) throw new Error("Bitte ein Antragsboard und ein zugehöriges Konto auswählen.");
  if (accountId && !(await db.select({id:accounts.id}).from(accounts).where(trashAnd(activeRows.accounts, eq(accounts.id,accountId)))).length) throw new Error("Das Konto ist nicht verfügbar.");
  await db
    .insert(financeBoardSources)
    .values({ financeBoardId: id, boardId, accountId })
    .onConflictDoNothing();
  rev(id);
}

export async function removeFinanceSourceAction(
  id: number,
  boardId: number,
): Promise<void> {
  await requireFinanceManage(id);
  if (!isDbId(boardId)) return;
  await db
    .delete(financeBoardSources)
    .where(
      and(
        eq(financeBoardSources.financeBoardId, id),
        eq(financeBoardSources.boardId, boardId),
      ),
    );
  rev(id);
}

export async function setFinanceSourceExpiredStatusAction(
  id: number,
  boardId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const { fb } = await requireFinanceManage(id);
  const raw = formData.get("expiredStatusId");
  if (typeof raw !== "string") return { error: "Ungültige Spalte." };
  const statusId = raw === "" ? null : Number(raw);
  if (
    statusId !== null &&
    (!Number.isSafeInteger(statusId) || statusId < 1 || statusId > 2_147_483_647)
  ) {
    return { error: "Ungültige Spalte." };
  }
  const { accessible } = await resolveSourceBoards(fb);
  if (!accessible.some((source) => source.id === boardId)) {
    return { error: "Das Quell-Board ist nicht verfügbar." };
  }
  if (statusId !== null) {
    const [status] = await db
      .select({ id: boardStatuses.id })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, statusId), eq(boardStatuses.boardId, boardId))));
    if (!status) return { error: "Die Spalte gehört nicht zu diesem Quell-Board." };
  }
  await db
    .update(financeBoardSources)
    .set({ expiredStatusId: statusId })
    .where(
      and(eq(financeBoardSources.financeBoardId, id), eq(financeBoardSources.boardId, boardId)),
    );
  rev(id);
  return { success: "Verfallen-Spalte gespeichert." };
}

// --- Freigaben ----------------------------------------------------------
export async function addFinanceAccessUserAction(
  id: number,
  formData: FormData,
): Promise<void> {
  await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel) return;
  const userId = Number(formData.get("userId"));
  if (!Number.isSafeInteger(userId) || userId < 1 || userId > 2147483647) return;
  // Freigaben nur an aktive Konten, nie an das Systemkonto (wie Sitzungen/Kassenbücher).
  const [u] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.isSystem, false)))
    .limit(1);
  if (!u) return; // ungültige userId (manipuliert) → No-op statt FK-500
  await db.insert(financeBoardAccess).values({ financeBoardId: id, userId, accessLevel }).onConflictDoUpdate({ target: [financeBoardAccess.financeBoardId, financeBoardAccess.userId], set: { accessLevel } });
  rev(id);
}

export async function addFinanceAccessGroupAction(
  id: number,
  formData: FormData,
): Promise<void> {
  await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel) return;
  const groupId = Number(formData.get("groupId"));
  if (!Number.isSafeInteger(groupId) || groupId < 1 || groupId > 2147483647) return;
  const [g] = await db
    .select({ id: groups.id })
    .from(groups)
    .where(trashAnd(activeRows.groups, eq(groups.id, groupId)))
    .limit(1);
  if (!g) return; // ungültige groupId (manipuliert) → No-op statt FK-500
  await db.insert(financeBoardAccess).values({ financeBoardId: id, groupId, accessLevel }).onConflictDoUpdate({ target: [financeBoardAccess.financeBoardId, financeBoardAccess.groupId], set: { accessLevel } });
  rev(id);
}

export async function removeFinanceAccessAction(
  id: number,
  accessId: number,
): Promise<void> {
  await requireFinanceManage(id);
  if (!isDbId(accessId)) return;
  await db
    .delete(financeBoardAccess)
    .where(
      and(
        eq(financeBoardAccess.id, accessId),
        eq(financeBoardAccess.financeBoardId, id),
      ),
    );
  rev(id);
}

// --- Haushaltsplan ------------------------------------------------------
export async function addPlanItemAction(
  id: number,
  parentId: number | null,
  kind: "income" | "expense" = "expense",
): Promise<void> {
  await requireFinanceWrite(id);
  if (parentId != null && !isDbId(parentId)) return;
  // davon-Positionen erben die Art (Einnahme/Ausgabe) ihres Haushaltstitels und
  // erhalten nie eine eigene Titelnummer.
  let effectiveKind: "income" | "expense" = kind === "income" ? "income" : "expense";
  if (parentId) {
    const [p] = await db
      .select({
        kind: financePlanItems.kind,
        boardId: financePlanItems.financeBoardId,
        parentId: financePlanItems.parentId,
      })
      .from(financePlanItems)
      .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, parentId)))
      .limit(1);
    // Haushaltstitel muss zu DIESEM Finanzboard gehören (keine board-übergreifende
    // Verknüpfung über manipuliertes parentId) und selbst ein Titel sein (eine Ebene).
    if (!p || p.boardId !== id || p.parentId != null) return;
    effectiveKind = p.kind;
  }
  const [row] = await db
    .select({ m: max(financePlanItems.position) })
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, id)));
  await db.insert(financePlanItems).values({
    financeBoardId: id,
    parentId: parentId ?? null,
    kind: effectiveKind,
    position: (row?.m ?? -1) + 1,
  });
  rev(id);
}

/**
 * Finanzübersicht einer Planposition, sofern die angemeldete Person sie
 * bearbeiten darf. Anmeldung und ID werden vor jeder Abfrage geprüft; fehlende
 * und fremde Positionen sind nicht unterscheidbar.
 */
async function editablePlanItemBoardId(itemId: unknown): Promise<number | null> {
  const user = await requireUser();
  if (!isDbId(itemId)) return null;
  const [it] = await db
    .select({ fb: financePlanItems.financeBoardId })
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, itemId)))
    .limit(1);
  const fb = it ? await getFinanceBoardById(it.fb) : undefined;
  return fb && (await canEditFinanceBoard(user, fb)) ? fb.id : null;
}

type PlanTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Summe der davon-Beträge eines Haushaltstitels (innerhalb der Transaktion gelesen). */
async function planDavonSum(tx: PlanTx, titleId: number): Promise<number | null> {
  const children = await tx
    .select({ plannedAmount: financePlanItems.plannedAmount })
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.parentId, titleId)));
  return davonSum(children);
}

/**
 * Hält den gespeicherten Ansatz eines Haushaltstitels synchron mit der Summe
 * seiner davon-Beträge. Ohne davon-Beträge bleibt der zuletzt gespeicherte
 * Ansatz stehen (er ist dann wieder manuell editierbar).
 */
async function syncPlanTitleAmount(tx: PlanTx, titleId: number): Promise<string | null> {
  const sum = await planDavonSum(tx, titleId);
  if (sum == null) return null;
  if (!davonSumWithinLimit(sum)) return "Die Summe der davon-Positionen ist zu groß (max. 20.000.000,00 €).";
  await tx.update(financePlanItems).set({ plannedAmount: sum }).where(eq(financePlanItems.id, titleId));
  return null;
}

class PlanItemError extends Error {}

export async function editPlanItemAction(
  itemId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const fbId = await editablePlanItemBoardId(itemId);
  if (!fbId) return { error: "Position nicht gefunden." };
  const title = stripControlChars(formData.get("title")).slice(0, 200);
  const rawAmount = String(formData.get("plannedAmount") ?? "").trim();
  const parsedAmount = parseEuroToCents(rawAmount);
  const invalidAmount = rawAmount !== "" && parsedAmount === null;
  try {
    await db.transaction(async (tx) => {
      const [item] = await tx
        .select({ id: financePlanItems.id, parentId: financePlanItems.parentId, fb: financePlanItems.financeBoardId })
        .from(financePlanItems)
        .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, itemId)))
        .limit(1);
      if (!item || item.fb !== fbId) throw new PlanItemError("Position nicht gefunden.");
      // Den Haushaltstitel sperren: serialisiert parallele Änderungen seiner
      // davon-Positionen, damit die gespeicherte Summe stimmt.
      const titleId = item.parentId ?? item.id;
      await tx.select({ id: financePlanItems.id }).from(financePlanItems).where(eq(financePlanItems.id, titleId)).for("update");
      if (item.parentId != null) {
        // davon-Position: nur Bezeichnung + Betrag. Eine gesendete Titelnummer
        // wird ignoriert; eine bisherige (Alt-)Nummer bleibt unverändert gespeichert.
        if (invalidAmount) throw new PlanItemError("Betrag ungültig oder zu groß (max. 20.000.000,00 €).");
        await tx.update(financePlanItems).set({ title, plannedAmount: parsedAmount }).where(eq(financePlanItems.id, itemId));
        const error = await syncPlanTitleAmount(tx, titleId);
        if (error) throw new PlanItemError(error);
        return;
      }
      const haushaltstitel = stripControlChars(formData.get("haushaltstitel")).slice(0, 60);
      const sum = await planDavonSum(tx, item.id);
      if (sum != null) {
        // Ansatz = Summe der davon-Beträge; eine manuelle Eingabe wird ignoriert.
        if (!davonSumWithinLimit(sum)) throw new PlanItemError("Die Summe der davon-Positionen ist zu groß (max. 20.000.000,00 €).");
        await tx.update(financePlanItems).set({ haushaltstitel, title, plannedAmount: sum }).where(eq(financePlanItems.id, itemId));
        return;
      }
      // Nicht-leere, aber ungültige/zu große Eingabe NICHT still als „leer" speichern.
      if (invalidAmount) throw new PlanItemError("Betrag ungültig oder zu groß (max. 20.000.000,00 €).");
      await tx.update(financePlanItems).set({ haushaltstitel, title, plannedAmount: parsedAmount }).where(eq(financePlanItems.id, itemId));
    });
  } catch (error) {
    if (error instanceof PlanItemError) return { error: error.message };
    throw error;
  }
  rev(fbId);
  return { success: "Gespeichert." };
}

export async function deletePlanItemAction(itemId: number): Promise<void> {
  const fbId = await editablePlanItemBoardId(itemId);
  if (!fbId) return;
  await db.transaction(async (tx) => {
    const [item] = await tx
      .select({ parentId: financePlanItems.parentId, fb: financePlanItems.financeBoardId })
      .from(financePlanItems)
      .where(eq(financePlanItems.id, itemId))
      .limit(1);
    if (!item || item.fb !== fbId) return;
    if (item.parentId != null) await tx.select({ id: financePlanItems.id }).from(financePlanItems).where(eq(financePlanItems.id, item.parentId)).for("update");
    await tx.delete(financePlanItems).where(eq(financePlanItems.id, itemId));
    // Löschen einer davon-Position aktualisiert den Ansatz ihres Haushaltstitels.
    if (item.parentId != null) await syncPlanTitleAmount(tx, item.parentId);
  });
  rev(fbId);
}

// --- Restbetrag zum Jahresende ------------------------------------------

/**
 * Legt den Restbetrag zum Jahresende eines Ausgaben-Haushaltstitels fest oder
 * ändert ihn. `previousItemId` ist der Titel, an dem der Restbetrag bisher hing
 * (Wechsel des Titels in einer Zeile): Er wird in derselben Transaktion geleert.
 * Beide Titelzeilen werden gesperrt (aufsteigend, deadlock-frei), damit parallele
 * Änderungen nicht zwei Zeilen auf denselben Titel legen.
 */
export async function saveYearEndReserveAction(
  fbId: number,
  previousItemId: number | null,
  _prev: State,
  formData: FormData,
): Promise<State> {
  await requireFinanceWrite(fbId);
  const input = parseYearEndReserveInput(formData, previousItemId);
  if ("error" in input) return { error: input.error };
  const { itemId, amount, previous } = input;
  try {
    await db.transaction(async (tx) => {
      const ids = [...new Set([itemId, previous].filter((v): v is number => v != null))].sort((a, b) => a - b);
      const rows = await tx
        .select({ id: financePlanItems.id, fb: financePlanItems.financeBoardId, parentId: financePlanItems.parentId, kind: financePlanItems.kind, reserve: financePlanItems.yearEndReserve })
        .from(financePlanItems)
        .where(inArray(financePlanItems.id, ids))
        .orderBy(financePlanItems.id)
        .for("update");
      const target = rows.find((r) => r.id === itemId);
      if (!target || target.fb !== fbId || !canCarryYearEndReserve(target)) throw new PlanItemError("Bitte einen Ausgaben-Haushaltstitel auswählen.");
      if (target.id !== previous && target.reserve != null) throw new PlanItemError("Für diesen Haushaltstitel ist bereits ein Restbetrag festgelegt.");
      await tx.update(financePlanItems).set({ yearEndReserve: amount }).where(eq(financePlanItems.id, target.id));
      const old = previous != null && previous !== target.id ? rows.find((r) => r.id === previous) : undefined;
      if (old && old.fb === fbId) await tx.update(financePlanItems).set({ yearEndReserve: null }).where(eq(financePlanItems.id, old.id));
    });
  } catch (error) {
    if (error instanceof PlanItemError) return { error: error.message };
    throw error;
  }
  rev(fbId);
  return { success: "Gespeichert." };
}

/** Entfernt den Restbetrag zum Jahresende eines Haushaltstitels (der Titel bleibt). */
export async function removeYearEndReserveAction(fbId: number, itemId: number): Promise<void> {
  await requireFinanceWrite(fbId);
  if (!isDbId(itemId)) return;
  await db
    .update(financePlanItems)
    .set({ yearEndReserve: null })
    .where(and(eq(financePlanItems.id, itemId), eq(financePlanItems.financeBoardId, fbId)));
  rev(fbId);
}

export async function updateFinanceAccessLevelAction(id: number, accessId: number, formData: FormData): Promise<void> {
  await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel || !isDbId(accessId)) return;
  await db.transaction(async (tx) => {
    const [grant] = await tx
      .select({ id: financeBoardAccess.id, userId: financeBoardAccess.userId, groupId: financeBoardAccess.groupId })
      .from(financeBoardAccess)
      .where(and(eq(financeBoardAccess.id, accessId), eq(financeBoardAccess.financeBoardId, id)))
      .for("update");
    if (!grant) return;
    if (grant.userId != null) {
      const [target] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, grant.userId), eq(users.isActive, true), eq(users.isSystem, false))).for("share");
      if (!target) return;
    } else if (grant.groupId != null) {
      const [target] = await tx.select({ id: groups.id }).from(groups).where(trashAnd(activeRows.groups, eq(groups.id, grant.groupId))).for("share");
      if (!target) return;
    } else {
      return;
    }
    await tx.update(financeBoardAccess).set({ accessLevel }).where(and(eq(financeBoardAccess.id, accessId), eq(financeBoardAccess.financeBoardId, id)));
  });
  rev(id);
}
