// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";
import { deleteConfirmationError } from "@/lib/confirmation";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isDbId } from "@/lib/db-id";
import {
  canEditInventoryBoard,
  getInventoryBoardById,
  InventoryForbiddenError,
} from "@/lib/inventory";
import {
  getAvailableItemQuantity,
  getInventoryItemById,
} from "@/lib/inventory-items";
import {
  addLoanItem,
  approveLoan,
  createDefect,
  createLoan,
  deleteDefect,
  deleteLoan,
  getDefectById,
  getLoanById,
  LoanCapacityError,
  rejectLoan,
  removeLoanItem,
  returnLoan,
  setDefectResolved,
  setLoanBorrowerNote,
} from "@/lib/inventory-loans";
import type { InventoryItem, User } from "@/lib/db/schema";

/** Gegenstand mit Schreibrecht am Inventar oder null. `requireUser` läuft vor
 * jeder Abfrage (leitet ohne Anmeldung um, wird nie abgefangen); fehlende und
 * fremde Gegenstände sind ununterscheidbar. */
async function editableItem(user: User, itemId: number): Promise<InventoryItem | null> {
  const item = await getInventoryItemById(itemId);
  if (!item) return null;
  const board = await getInventoryBoardById(item.boardId);
  return board && (await canEditInventoryBoard(user, board)) ? item : null;
}

async function itemContext(itemId: number) {
  const user = await requireUser();
  const item = await editableItem(user, itemId);
  return item ? { userId: user.id, item } : null;
}

async function loanContext(loanId: unknown) {
  const user = await requireUser();
  if (!isDbId(Number(loanId))) return null;
  const loan = await getLoanById(Number(loanId));
  const item = loan ? await editableItem(user, loan.itemId) : null;
  return loan && item ? { userId: user.id, sessionVersion: user.sessionVersion, loan, item } : null;
}

async function defectContext(defectId: unknown) {
  const user = await requireUser();
  if (!isDbId(Number(defectId))) return null;
  const defect = await getDefectById(Number(defectId));
  const item = defect ? await editableItem(user, defect.itemId) : null;
  return defect && item ? { defect, item } : null;
}

/** Fehlend und fremd führen zur selben Meldung (kein Existenz-Orakel). */
function denied(): never {
  throw new Error("Kein Zugriff.");
}

function revItem(item: InventoryItem) {
  revalidatePath(`/intern/inventar/item/${item.id}`);
  revalidatePath(`/intern/inventar/${item.boardId}`);
}

function text(fd: FormData, k: string, max = 500): string | null {
  const v = fd.get(k);
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
}
function date(fd: FormData, k: string): string | null {
  const v = fd.get(k);
  // akzeptiert Datum (YYYY-MM-DD) und Datum+Uhrzeit (datetime-local)
  return typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(v.trim())
    ? v.trim()
    : null;
}

// --- Entleihvorgänge ----------------------------------------------------

export async function createLoanAction(fd: FormData): Promise<void> {
  const itemId = Number(fd.get("itemId"));
  const ctx = await itemContext(itemId);
  if (!ctx) denied();
  const { userId, item } = ctx;
  const borrower = text(fd, "borrower", 200);
  if (!borrower) return;
  // Mengen-Gegenstand: gewünschte Anzahl (1..verfügbar). Einzel-Item bleibt 1.
  let quantity = 1;
  if (item.quantity > 1) {
    const avail = await getAvailableItemQuantity(itemId);
    if (avail <= 0) return; // nichts mehr verfügbar
    const raw = fd.get("quantity");
    const n = typeof raw === "string" ? Number.parseInt(raw.trim(), 10) : NaN;
    quantity = Number.isInteger(n) && n >= 1 ? Math.min(n, avail) : 1;
  }
  try {
    await createLoan([{ itemId, quantity }], userId, {
      borrower,
      borrowerEmail: null,
      purpose: text(fd, "purpose"),
      startDate: date(fd, "startDate"),
      endDate: date(fd, "endDate"),
      notes: text(fd, "notes", 2000),
    });
  } catch (e) {
    // Die Menge wurde zwischen Vorprüfung und Anlage vergeben (oder das
    // Einzelstück ist bereits verliehen). Wie die übrigen Abbrüche in dieser
    // Datei ohne Meldung zurückkehren — die Seite lädt neu und zeigt den
    // aktuellen Bestand. Alles andere weiterwerfen.
    if (!(e instanceof LoanCapacityError)) throw e;
  }
  revItem(item);
}

export async function returnLoanAction(fd: FormData): Promise<void> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) denied();
  const { loan, item } = ctx;
  await returnLoan(loan.id);
  revItem(item);
}

export async function deleteLoanAction(fd: FormData): Promise<{error?:string}|void> {
  return deleteLoanConfirmedAction(Number(fd.get("loanId")),fd.get("confirmation"));
}
export async function deleteLoanConfirmedAction(loanId:number,confirmation?:unknown):Promise<{error?:string}|void>{
  await requireUser();
  const invalid=deleteConfirmationError(confirmation);if(invalid)return invalid;
  const ctx=await loanContext(loanId);if(!ctx)denied();
  const {loan,item,userId,sessionVersion}=ctx;
  try {
    await deleteLoan(loan.id,userId,sessionVersion);
  } catch (e) {
    if (e instanceof InventoryForbiddenError) denied();
    throw e;
  }
  revItem(item);redirect(`/intern/inventar/item/${item.id}`);
}

export async function approveLoanAction(fd: FormData): Promise<void> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) denied();
  const { loan, item } = ctx;
  try {
    await approveLoan(loan.id);
  } catch (e) {
    // Bestand inzwischen vergeben: wie bei createLoanAction still neu laden.
    if (!(e instanceof LoanCapacityError)) throw e;
  }
  revItem(item);
}

export async function rejectLoanAction(fd: FormData): Promise<void> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) denied();
  const { loan, item, userId, sessionVersion } = ctx;
  try {
    await rejectLoan(loan.id, userId, sessionVersion);
  } catch (e) {
    if (e instanceof InventoryForbiddenError) denied();
    throw e;
  }
  revItem(item);
}

export type BorrowerNoteState = { ok?: boolean; error?: string };

export async function setLoanBorrowerNoteAction(
  _prev: BorrowerNoteState,
  fd: FormData,
): Promise<BorrowerNoteState> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) return { error: "Kein Zugriff." };
  const { loan, item } = ctx;
  const note = text(fd, "borrowerNote", 3000);
  await setLoanBorrowerNote(loan.id, note);
  revItem(item);
  revalidatePath(`/intern/inventar/loan/${loan.id}`);
  return { ok: true };
}

/** Ein weiteres Stück derselben Gruppe dem Vorgang zuordnen (bestätigte Menge). */
export async function addLoanItemAction(fd: FormData): Promise<void> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) denied();
  const { loan, item } = ctx;
  const itemId = Number(fd.get("itemId"));
  if (isDbId(itemId)) await addLoanItem(loan.id, itemId);
  revItem(item);
  revalidatePath(`/intern/inventar/loan/${loan.id}`);
}

/** Ein zugeordnetes Stück aus dem Vorgang entfernen (mind. 1 bleibt). */
export async function removeLoanItemAction(fd: FormData): Promise<void> {
  const ctx = await loanContext(fd.get("loanId"));
  if (!ctx) denied();
  const { loan, item } = ctx;
  const itemId = Number(fd.get("itemId"));
  if (isDbId(itemId)) await removeLoanItem(loan.id, itemId);
  revItem(item);
  revalidatePath(`/intern/inventar/loan/${loan.id}`);
}

// --- Mängel -------------------------------------------------------------

export async function createDefectAction(fd: FormData): Promise<void> {
  const itemId = Number(fd.get("itemId"));
  const ctx = await itemContext(itemId);
  if (!ctx) denied();
  const { userId, item } = ctx;
  const description = text(fd, "description", 1000);
  if (!description) return;
  await createDefect(itemId, userId, description);
  revItem(item);
}

export async function toggleDefectAction(fd: FormData): Promise<void> {
  const ctx = await defectContext(fd.get("defectId"));
  if (!ctx) denied();
  const { defect, item } = ctx;
  await setDefectResolved(defect.id, !defect.resolvedAt);
  revItem(item);
}

export async function deleteDefectAction(fd: FormData): Promise<void> {
  const ctx = await defectContext(fd.get("defectId"));
  if (!ctx) denied();
  const { defect, item } = ctx;
  await deleteDefect(defect.id);
  revItem(item);
}
