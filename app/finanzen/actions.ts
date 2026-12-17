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
import { accounts, boards, boardStatuses, financeBoards, financeBoardAccess, financeBoardAccounts, financeBoardExpenseAccounts, financeBoardSources, financePlanItems, groups, userFinanceBoardOrder, users, type User } from "@/lib/db/schema";
import { requireAdmin, requireUser } from "@/lib/auth";
import { canAccessBoard } from "@/lib/authz";
import { normalizeOrderIds } from "@/lib/board-order";
import { canEditFinanceBoard, getAccessibleFinanceBoards, getFinanceBoardById, lockLiveFinanceActor, requireFinanceManage, requireFinanceWrite, resolveSourceBoards } from "@/lib/finance";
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
  const { user } = await requireFinanceManage(id);
  const name = sanitizeSingleLine(formData.get("name"));
  if (!name) return { error: "Name erforderlich." };
  const description = sanitizeMultiLine(formData.get("description")).slice(0, 500) || null;
  const saved = await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return false;
    await tx
      .update(financeBoards)
      .set({ name: name.slice(0, 120), description })
      .where(eq(financeBoards.id, id));
    return true;
  });
  if (!saved) return { error: "Kein Zugriff." };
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
  const { user } = await requireFinanceManage(id);
  const accountId = Number(formData.get("accountId"));
  if (!isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    const [acc] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(trashAnd(activeRows.accounts, eq(accounts.id, accountId)))
      .for("share")
      .limit(1);
    if (!acc) return;
    await tx
      .insert(financeBoardAccounts)
      .values({ financeBoardId: id, accountId })
      .onConflictDoNothing();
  });
  rev(id);
}

export async function removeFinanceAccountAction(
  id: number,
  accountId: number,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  if (!isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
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
  const { user } = await requireFinanceManage(id);
  const accountId = Number(formData.get("accountId"));
  if (!isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    const [belongs] = await tx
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
    await tx
      .insert(financeBoardExpenseAccounts)
      .values({ financeBoardId: id, accountId })
      .onConflictDoNothing();
  });
  rev(id);
}

export async function removeFinanceExpenseAccountAction(
  id: number,
  accountId: number,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  if (!isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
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

export async function addFinanceSourceAction(
  id: number,
  formData: FormData,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  const boardId = Number(formData.get("boardId"));
  if (!isDbId(boardId)) return;
  const accountId = Number(formData.get("accountId")) || null;
  if (accountId !== null && !isDbId(accountId)) return;
  await db.transaction(async (tx) => {
    const live = await lockLiveFinanceActor(tx, user, id, "manage");
    if (!live) return;
    const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, boardId))).for("share").limit(1);
    if (!board || !(await canAccessBoard(live.user, board, "read", tx))) return;
    if (await isFiscalYearArchived(board.fiscalYearId, tx)) throw new Error("Antragsboards archivierter Haushaltsjahre können nicht als Quelle verwendet werden.");
    if (live.fb.cashbookId && (!board.isApplicationBoard || !accountId)) throw new Error("Bitte ein Antragsboard und ein zugehöriges Konto auswählen.");
    if (accountId != null) {
      const [acc] = await tx.select({ id: accounts.id }).from(accounts).where(trashAnd(activeRows.accounts, eq(accounts.id, accountId))).for("share").limit(1);
      if (!acc) throw new Error("Das Konto ist nicht verfügbar.");
    }
    await tx
      .insert(financeBoardSources)
      .values({ financeBoardId: id, boardId, accountId })
      .onConflictDoNothing();
  });
  rev(id);
}

export async function removeFinanceSourceAction(
  id: number,
  boardId: number,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  if (!isDbId(boardId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    await tx
      .delete(financeBoardSources)
      .where(
        and(
          eq(financeBoardSources.financeBoardId, id),
          eq(financeBoardSources.boardId, boardId),
        ),
      );
  });
  rev(id);
}

export async function setFinanceSourceExpiredStatusAction(
  id: number,
  boardId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const { user, fb } = await requireFinanceManage(id);
  if (!isDbId(boardId)) return { error: "Ungültiges Quell-Board." };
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
  const err = await db.transaction(async (tx): Promise<string | null> => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return "Kein Zugriff.";
    if (statusId !== null) {
      const [status] = await tx
        .select({ id: boardStatuses.id })
        .from(boardStatuses)
        .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, statusId), eq(boardStatuses.boardId, boardId))))
        .for("share");
      if (!status) return "Die Spalte gehört nicht zu diesem Quell-Board.";
    }
    await tx
      .update(financeBoardSources)
      .set({ expiredStatusId: statusId })
      .where(
        and(eq(financeBoardSources.financeBoardId, id), eq(financeBoardSources.boardId, boardId)),
      );
    return null;
  });
  if (err) return { error: err };
  rev(id);
  return { success: "Verfallen-Spalte gespeichert." };
}

// --- Freigaben ----------------------------------------------------------
export async function addFinanceAccessUserAction(
  id: number,
  formData: FormData,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel) return;
  const userId = Number(formData.get("userId"));
  if (!isDbId(userId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    // Freigaben nur an aktive Konten, nie an das Systemkonto (unter FOR SHARE).
    const [u] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.isActive, true), eq(users.isSystem, false)))
      .for("share")
      .limit(1);
    if (!u) return;
    await tx.insert(financeBoardAccess).values({ financeBoardId: id, userId, accessLevel }).onConflictDoUpdate({ target: [financeBoardAccess.financeBoardId, financeBoardAccess.userId], set: { accessLevel } });
  });
  rev(id);
}

export async function addFinanceAccessGroupAction(
  id: number,
  formData: FormData,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel) return;
  const groupId = Number(formData.get("groupId"));
  if (!isDbId(groupId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    const [g] = await tx
      .select({ id: groups.id })
      .from(groups)
      .where(trashAnd(activeRows.groups, eq(groups.id, groupId)))
      .for("share")
      .limit(1);
    if (!g) return;
    await tx.insert(financeBoardAccess).values({ financeBoardId: id, groupId, accessLevel }).onConflictDoUpdate({ target: [financeBoardAccess.financeBoardId, financeBoardAccess.groupId], set: { accessLevel } });
  });
  rev(id);
}

export async function removeFinanceAccessAction(
  id: number,
  accessId: number,
): Promise<void> {
  const { user } = await requireFinanceManage(id);
  if (!isDbId(accessId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
    await tx
      .delete(financeBoardAccess)
      .where(
        and(
          eq(financeBoardAccess.id, accessId),
          eq(financeBoardAccess.financeBoardId, id),
        ),
      );
  });
  rev(id);
}

// --- Haushaltsplan ------------------------------------------------------
export async function addPlanItemAction(
  id: number,
  parentId: number | null,
  kind: "income" | "expense" = "expense",
): Promise<void> {
  const { user } = await requireFinanceWrite(id);
  if (parentId != null && !isDbId(parentId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "write"))) return;
    // davon-Positionen erben die Art (Einnahme/Ausgabe) ihres Haushaltstitels und
    // erhalten nie eine eigene Titelnummer.
    let effectiveKind: "income" | "expense" = kind === "income" ? "income" : "expense";
    if (parentId) {
      const [p] = await tx
        .select({
          kind: financePlanItems.kind,
          boardId: financePlanItems.financeBoardId,
          parentId: financePlanItems.parentId,
        })
        .from(financePlanItems)
        .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, parentId)))
        .for("update")
        .limit(1);
      if (!p || p.boardId !== id || p.parentId != null) return;
      effectiveKind = p.kind;
    }
    const [row] = await tx
      .select({ m: max(financePlanItems.position) })
      .from(financePlanItems)
      .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, id)));
    await tx.insert(financePlanItems).values({
      financeBoardId: id,
      parentId: parentId ?? null,
      kind: effectiveKind,
      position: (row?.m ?? -1) + 1,
    });
  });
  rev(id);
}

/**
 * Finanzübersicht einer Planposition, sofern die angemeldete Person sie
 * bearbeiten darf. Anmeldung und ID werden vor jeder Abfrage geprüft; fehlende
 * und fremde Positionen sind nicht unterscheidbar.
 */
async function editablePlanItemBoard(itemId: unknown): Promise<{ user: User; fbId: number } | null> {
  const user = await requireUser();
  if (!isDbId(itemId)) return null;
  const [it] = await db
    .select({ fb: financePlanItems.financeBoardId })
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, itemId)))
    .limit(1);
  const fb = it ? await getFinanceBoardById(it.fb) : undefined;
  return fb && (await canEditFinanceBoard(user, fb)) ? { user, fbId: fb.id } : null;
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
  const resolved = await editablePlanItemBoard(itemId);
  if (!resolved) return { error: "Position nicht gefunden." };
  const { user, fbId } = resolved;
  const title = stripControlChars(formData.get("title")).slice(0, 200);
  const rawAmount = String(formData.get("plannedAmount") ?? "").trim();
  const parsedAmount = parseEuroToCents(rawAmount);
  const invalidAmount = rawAmount !== "" && parsedAmount === null;
  try {
    await db.transaction(async (tx) => {
      if (!(await lockLiveFinanceActor(tx, user, fbId, "write"))) throw new PlanItemError("Position nicht gefunden.");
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
  const resolved = await editablePlanItemBoard(itemId);
  if (!resolved) return;
  const { user, fbId } = resolved;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, fbId, "write"))) return;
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
  const { user } = await requireFinanceWrite(fbId);
  const input = parseYearEndReserveInput(formData, previousItemId);
  if ("error" in input) return { error: input.error };
  const { itemId, amount, previous } = input;
  try {
    await db.transaction(async (tx) => {
      if (!(await lockLiveFinanceActor(tx, user, fbId, "write"))) throw new PlanItemError("Kein Zugriff.");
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
  const { user } = await requireFinanceWrite(fbId);
  if (!isDbId(itemId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, fbId, "write"))) return;
    await tx
      .update(financePlanItems)
      .set({ yearEndReserve: null })
      .where(and(eq(financePlanItems.id, itemId), eq(financePlanItems.financeBoardId, fbId)));
  });
  rev(fbId);
}

export async function updateFinanceAccessLevelAction(id: number, accessId: number, formData: FormData): Promise<void> {
  const { user } = await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel || !isDbId(accessId)) return;
  await db.transaction(async (tx) => {
    if (!(await lockLiveFinanceActor(tx, user, id, "manage"))) return;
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
