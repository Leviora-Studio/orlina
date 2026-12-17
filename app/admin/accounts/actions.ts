// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";

import { revalidatePath } from "next/cache";
import { eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { accounts, financeBoards } from "@/lib/db/schema";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/db-errors";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";
import { isAccountYearArchived } from "@/lib/archive-access";
import { validIban } from "@/lib/cashbook/validation";

export type State = { error?: string; success?: string };

const nameSchema = z.object({
  name: z.string().trim().min(1, "Bezeichnung erforderlich.").max(120),
});

function parseIban(raw: FormDataEntryValue | null): { iban: string } | { error: string } {
  const normalized = typeof raw === "string" ? raw.replace(/\s+/g, "").toUpperCase() : "";
  if (!normalized || !validIban(normalized)) {
    return { error: "Bitte eine gültige IBAN eingeben." };
  }
  return { iban: normalized };
}

export async function createAccountAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const iban = parseIban(formData.get("iban"));
  if ("error" in iban) return iban;

  const source = await parseFinanceBoard(formData.get("financeBoardId"));
  if ("error" in source) return source;
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const exists = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(eq(accounts.name, parsed.data.name))
        .limit(1);
      if (exists.length) return { error: "Dieses Konto gibt es bereits." };
      if (source.id != null) {
        const [fb] = await tx
          .select({ id: financeBoards.id, accountId: financeBoards.accountId, year: financeBoards.year })
          .from(financeBoards)
          .where(trashAnd(activeRows.financeBoards, eq(financeBoards.id, source.id)))
          .for("share");
        if (!fb) return { error: "Bitte ein vorhandenes Finanzboard auswählen." };
        if (await isAccountYearArchived(fb.accountId, fb.year, tx)) {
          return { error: "Finanzboards archivierter Haushaltsjahre können nicht zugeordnet werden." };
        }
      }
      const [row] = await tx.select({ m: max(accounts.position) }).from(accounts).where(activeRows.accounts);
      await tx
        .insert(accounts)
        .values({ name: parsed.data.name, iban: iban.iban, financeBoardId: source.id, position: (row?.m ?? -1) + 1 });
      return { success: `Konto „${parsed.data.name}" angelegt.` };
    });
    if (res.error) return res;
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "Dieses Konto gibt es bereits." };
    if (isForeignKeyViolation(error)) return { error: "Das Finanzboard wurde zwischenzeitlich gelöscht. Bitte erneut auswählen." };
    throw error;
  }
  revalidatePath("/admin/accounts");
  revalidatePath("/intern/kassenbuch", "layout");
  return { success: `Konto „${parsed.data.name}" angelegt.` };
}

export async function updateAccountIbanAction(
  accountId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!Number.isSafeInteger(accountId) || accountId < 1 || accountId > 2147483647) return { error: "Ungültiges Konto." };
  const iban = parseIban(formData.get("iban"));
  if ("error" in iban) return iban;
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const rows = await tx
      .update(accounts)
      .set({ iban: iban.iban })
      .where(trashAnd(activeRows.accounts, eq(accounts.id, accountId)))
      .returning({ id: accounts.id });
    if (!rows.length) return { error: "Konto nicht gefunden." };
    return { success: "IBAN gespeichert." };
  });
  if (res.error) return res;
  revalidatePath("/admin/accounts");
  revalidatePath("/intern/kassenbuch", "layout");
  return res;
}

export async function renameAccountAction(
  accountId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!Number.isSafeInteger(accountId) || accountId < 1 || accountId > 2147483647) return { error: "Ungültiges Konto." };
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  const res = await db.transaction(async (tx): Promise<State> => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    const [current] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(trashAnd(activeRows.accounts, eq(accounts.id, accountId)))
      .for("update");
    if (!current) return { error: "Konto nicht gefunden." };
    const clash = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.name, parsed.data.name))
      .limit(1);
    if (clash[0] && clash[0].id !== accountId) {
      return { error: "Diese Bezeichnung ist bereits vergeben." };
    }
    await tx
      .update(accounts)
      .set({ name: parsed.data.name })
      .where(eq(accounts.id, accountId));
    return { success: "Umbenannt." };
  });
  if (res.error) return res;
  revalidatePath("/admin/accounts");
  return res;
}

export async function deleteAccountAction(accountId: number, confirmation?: unknown): Promise<State | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "account", accountId, confirmation); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/accounts"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

async function parseFinanceBoard(value: FormDataEntryValue | null): Promise<{id:number|null}|{error:string}> {
  if(value == null || value === "")return {id:null};
  const id=typeof value === "string" && /^\d+$/.test(value) ? Number(value) : NaN;
  if(!Number.isSafeInteger(id)||id<1||id>2147483647)return {error:"Bitte ein vorhandenes Finanzboard auswählen."};
  const [fb]=await db.select({id:financeBoards.id,accountId:financeBoards.accountId,year:financeBoards.year}).from(financeBoards).where(trashAnd(activeRows.financeBoards, eq(financeBoards.id,id)));
  if(!fb)return {error:"Bitte ein vorhandenes Finanzboard auswählen."};
  if(await isAccountYearArchived(fb.accountId, fb.year))return {error:"Finanzboards archivierter Haushaltsjahre können nicht zugeordnet werden."};
  return {id};
}
export async function assignAccountFinanceBoardAction(accountId:number,_prev:State,formData:FormData):Promise<State> {
  const user=await requireAdmin();
  const source=await parseFinanceBoard(formData.get("financeBoardId"));
  if("error" in source)return source;
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      if (source.id != null) {
        const [fb] = await tx.select({ id: financeBoards.id, accountId: financeBoards.accountId, year: financeBoards.year })
          .from(financeBoards).where(trashAnd(activeRows.financeBoards, eq(financeBoards.id, source.id))).for("share");
        if (!fb) return { error: "Bitte ein vorhandenes Finanzboard auswählen." };
        if (await isAccountYearArchived(fb.accountId, fb.year, tx)) return { error: "Finanzboards archivierter Haushaltsjahre können nicht zugeordnet werden." };
      }
      const rows = await tx.update(accounts).set({ financeBoardId: source.id }).where(trashAnd(activeRows.accounts, eq(accounts.id, accountId))).returning({ id: accounts.id });
      if (!rows.length) return { error: "Konto nicht gefunden." };
      return { success: "Finanzboard-Zuordnung gespeichert." };
    });
    if (res.error) return res;
  } catch(error) { if(isForeignKeyViolation(error))return {error:"Das Finanzboard wurde zwischenzeitlich gelöscht. Bitte erneut auswählen."}; throw error; }
  revalidatePath("/admin/accounts"); revalidatePath("/intern", "layout");
  return {success:"Finanzboard-Zuordnung gespeichert."};
}
