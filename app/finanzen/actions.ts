// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";


import { parseAccessLevel } from "@/lib/access-level";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, boardStatuses, financeBoards, financeBoardAccess, financeBoardAccounts, financeBoardExpenseAccounts, financeBoardSources, financePlanItems, groups, userFinanceBoardOrder, users } from "@/lib/db/schema";
import { requireAdmin, requireUser } from "@/lib/auth";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { getAccessibleFinanceBoards, requireFinanceManage, requireFinanceWrite, resolveSourceBoards } from "@/lib/finance";
import { parseEuroToCents } from "@/lib/money";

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
  const valid = orderedIds.filter((id) => accessible.has(id));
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
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "Name erforderlich." };
  const description =
    String(formData.get("description") ?? "").trim().slice(0, 500) || null;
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
  catch(error) { return {error:error instanceof Error ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/finanzboards"); revalidatePath("/finanzen", "layout");
}

/** Betroffenes Konto hinzufügen (n:m) — mehrere Konten je Finanzboard möglich. */
export async function addFinanceAccountAction(
  id: number,
  formData: FormData,
): Promise<void> {
  await requireFinanceManage(id);
  const accountId = Number(formData.get("accountId"));
  if (!accountId) return;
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
  if (!accountId) return;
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
  if (!boardId) return;
  const board = await getBoardById(boardId);
  if (!board || !(await canAccessBoard(user, board))) return; // nur eigene Boards
  const accountId = Number(formData.get("accountId")) || null;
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
  const [u] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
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
  // Unterpunkte erben das Kind (Einnahme/Ausgabe) ihres Oberpunkts.
  let effectiveKind: "income" | "expense" = kind === "income" ? "income" : "expense";
  if (parentId) {
    const [p] = await db
      .select({
        kind: financePlanItems.kind,
        boardId: financePlanItems.financeBoardId,
      })
      .from(financePlanItems)
      .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, parentId)))
      .limit(1);
    // Oberpunkt muss zu DIESEM Finanzboard gehören (keine board-übergreifende
    // Verknüpfung über manipuliertes parentId).
    if (!p || p.boardId !== id) return;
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

async function planItemBoardId(itemId: number): Promise<number | null> {
  const [it] = await db
    .select({ fb: financePlanItems.financeBoardId })
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.id, itemId)))
    .limit(1);
  return it?.fb ?? null;
}

export async function editPlanItemAction(
  itemId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const fbId = await planItemBoardId(itemId);
  if (!fbId) return { error: "Position nicht gefunden." };
  await requireFinanceWrite(fbId);
  const haushaltstitel = String(formData.get("haushaltstitel") ?? "").slice(0, 60);
  const title = String(formData.get("title") ?? "").slice(0, 200);
  const rawAmount = String(formData.get("plannedAmount") ?? "").trim();
  const plannedAmount = parseEuroToCents(rawAmount);
  // Nicht-leere, aber ungültige/zu große Eingabe NICHT still als „leer" speichern.
  if (rawAmount !== "" && plannedAmount === null) {
    return { error: "Betrag ungültig oder zu groß (max. 20.000.000,00 €)." };
  }
  await db
    .update(financePlanItems)
    .set({ haushaltstitel, title, plannedAmount })
    .where(eq(financePlanItems.id, itemId));
  rev(fbId);
  return { success: "Gespeichert." };
}

export async function deletePlanItemAction(itemId: number): Promise<void> {
  const fbId = await planItemBoardId(itemId);
  if (!fbId) return;
  await requireFinanceWrite(fbId);
  await db.delete(financePlanItems).where(eq(financePlanItems.id, itemId));
  rev(fbId);
}

export async function updateFinanceAccessLevelAction(id: number, accessId: number, formData: FormData): Promise<void> {
  await requireFinanceManage(id);
  const accessLevel = parseAccessLevel(formData.get("accessLevel"));
  if (!accessLevel || !Number.isSafeInteger(accessId)) return;
  await db.update(financeBoardAccess).set({ accessLevel }).where(and(eq(financeBoardAccess.id, accessId), eq(financeBoardAccess.financeBoardId, id)));
  rev(id);
}
