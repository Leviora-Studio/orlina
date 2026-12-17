// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { requireUser } from "@/lib/auth";
import { saveCashbookArchive, testCashbookArchive } from "@/lib/cashbook/archive";
import { revalidatePath } from "next/cache";
import { reportErrorMessage } from "@/lib/reports/errors";
export async function saveCashbookArchiveAction(bookId:number,revision:number,input:unknown) {
 const user=await requireUser();
 try { await saveCashbookArchive(user,bookId,revision,input); }
 catch(error) { return {error:error instanceof Error&&error.name==="ZodError"?"Bitte alle Archiv-Einstellungen prüfen.":reportErrorMessage(error,"Bitte alle Archiv-Einstellungen prüfen.","cashbook-archive")}; }
 revalidatePath(`/intern/kassenbuch/${bookId}/einstellungen`);return {success:"Archiv-Einstellungen gespeichert."};
}
export async function testCashbookArchiveAction(bookId:number) {
 const user=await requireUser();
 try { await testCashbookArchive(user,bookId);return {success:"Verbindung OK – Stammordner erreichbar."}; }
 catch(error) { return {error:reportErrorMessage(error,"Verbindung konnte nicht geprüft werden.","cashbook-archive-test")}; }
}
