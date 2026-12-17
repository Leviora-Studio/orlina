// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";

import { missingBoardFields, missingBoardFieldsMessage, lockRoutingTarget, requiredLocationFieldKeys } from "@/lib/location-board-fields";
import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { locations } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";
import { isDbId } from "@/lib/db-id";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/db-errors";
import { sanitizeSingleLine } from "@/lib/text";

export type State = { error?: string; success?: string };

// sanitizeSingleLine statt roher String: trimmt (vorher unterlief „Zentrale "
// die Eindeutigkeitsprüfung), entfernt NUL (pg-Fehler → 500) und lässt
// Nur-Zero-Width-Namen als leer durchfallen — wie bei den Feedback-Bereichen.
const nameSchema = z.object({
  name: z
    .preprocess(sanitizeSingleLine, z.string())
    .pipe(z.string().min(1, "Name erforderlich.").max(80)),
});

async function createModuleLocation(module:"locations"|"finance", formData:FormData):Promise<State> {
  const user = await requireAdmin();
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const exists = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(trashAnd(activeRows.locations, and(eq(locations.name, parsed.data.name), eq(locations.module, module))))
        .limit(1);
      if (exists.length) return { error: "Standort-Name bereits vergeben." };

      const [row] = await tx.select({ m: max(locations.position) }).from(locations).where(activeRows.locations);
      await tx.insert(locations).values({
        name: parsed.data.name,
        module,
        enabled: false,
        position: (row?.m ?? -1) + 1,
      });
      return { success: `Standort „${parsed.data.name}" angelegt.` };
    });
    if (res.error) return res;
  } catch (e) {
    // Zwei Admins legen gleichzeitig denselben Namen an: Die Prüfung oben sieht
    // den anderen Datensatz noch nicht, der UNIQUE-Index schlägt zu. Vorher war
    // das ein 500er statt einer verständlichen Meldung.
    if (isUniqueViolation(e)) {
      return { error: "Standort-Name bereits vergeben." };
    }
    throw e;
  }
  revalidatePath("/admin/standorte");
  revalidatePath("/admin/finanzantraege-formular");
  revalidatePath("/");
  return { success: `Standort „${parsed.data.name}" angelegt.` };
}

export async function createLocationAction(_previous:State,form:FormData):Promise<State>{return createModuleLocation("locations",form);}
export async function createFinanceLocationAction(_previous:State,form:FormData):Promise<State>{return createModuleLocation("finance",form);}

export async function renameLocationAction(
  locationId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isDbId(locationId)) return { error: "Ungültiger Standort." };
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const [currentLocation] = await tx.select().from(locations).where(trashAnd(activeRows.locations, eq(locations.id, locationId))).for("update");
      if (!currentLocation) return { error: "Standort nicht gefunden." };
      const clash = await tx
        .select({ id: locations.id })
        .from(locations)
        .where(trashAnd(activeRows.locations, and(eq(locations.name, parsed.data.name), eq(locations.module, currentLocation.module))))
        .limit(1);
      if (clash[0] && clash[0].id !== locationId) {
        return { error: "Standort-Name bereits vergeben." };
      }
      await tx
        .update(locations)
        .set({ name: parsed.data.name })
        .where(eq(locations.id, locationId));
      return { success: "Umbenannt." };
    });
    if (res.error) return res;
  } catch (e) {
    if (isUniqueViolation(e)) {
      return { error: "Standort-Name bereits vergeben." };
    }
    throw e;
  }
  revalidatePath("/admin/standorte");
  revalidatePath("/admin/finanzantraege-formular");
  revalidatePath("/");
  return { success: "Umbenannt." };
}

export async function deleteLocationAction(locationId: number, confirmation?: unknown): Promise<{ error?: string } | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "location", locationId, confirmation); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/standorte"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

export async function setLocationTargetAction(
  locationId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isDbId(locationId)) return { error: "Ungültiger Standort." };
  // „Kein Ziel gewählt" (leer) und „ungültiger Wert" (NaN/Nachkommastellen)
  // strikt trennen: `Number("abc")` ist NaN und damit falsy — ein kaputter
  // Wert hätte sonst STILL das Routing entfernt und den Standort deaktiviert.
  const boardStr = String(formData.get("boardId") ?? "").trim();
  const statusStr = String(formData.get("statusId") ?? "").trim();

  if (!boardStr) {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      await tx
        .update(locations)
        .set({ targetBoardId: null, targetStatusId: null, enabled: false })
        .where(and(activeRows.locations, eq(locations.id, locationId)));
      return { success: "Ziel entfernt (Standort deaktiviert)." };
    });
    if (res.error) return res;
    revalidatePath("/admin/standorte");
    revalidatePath("/admin/finanzantraege-formular");
    revalidatePath("/");
    return res;
  }
  const boardId = Number(boardStr);
  if (!Number.isInteger(boardId) || boardId <= 0) {
    return { error: "Ungültiges Ziel-Board." };
  }
  if (!statusStr) {
    return { error: "Bitte auch eine Ziel-Spalte wählen." };
  }
  const statusId = Number(statusStr);
  if (!Number.isInteger(statusId) || statusId <= 0) {
    return { error: "Ungültige Ziel-Spalte." };
  }
  // Leih-System-Boards scheiden als Ziel aus: Sie tragen ausschließlich die
  // Tracking-Karten der Leihvorgänge, und die öffentlichen Kartenrouten weisen
  // Karten von dort mit 404 ab (lib/public-status.ts). Ein dorthin gerouteter
  // Antrag würde zwar angelegt, sein Status-Link führte aber sofort ins Leere —
  // die REST-API lehnt das Anlegen dort aus demselben Grund mit 409 ab.
  // Gesperrte Boards (abgeschlossenes Haushaltsjahr) nehmen keine Karten mehr an.
  // Alle Prüfungen laufen unter der Board-Sperre (parallel gelöscht/gesperrt).
  try {
    const result = await db.transaction(async (tx) => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const [sourceLocation] = await tx.select().from(locations).where(trashAnd(activeRows.locations, eq(locations.id, locationId))).for("update");
      if (!sourceLocation) return { error: "Standort nicht gefunden." };
      const target = await lockRoutingTarget(tx, boardId, statusId, { applicationBoard: sourceLocation.module === "finance" });
      if ("error" in target) return target;
      const zielBoard = target.board;
      const missing = await missingBoardFields(boardId, requiredLocationFieldKeys(sourceLocation.module, zielBoard), tx);
      if (missing.length) return { error: missingBoardFieldsMessage(missing) };
      await tx.update(locations)
        .set({ targetBoardId: boardId, targetStatusId: statusId })
        .where(eq(locations.id, locationId)).returning({ id: locations.id });
    });
    if (result?.error) return result;
  } catch (e) {
    // Board/Spalte wurde zwischen Prüfung und UPDATE gelöscht (RESTRICT-FK).
    if (isForeignKeyViolation(e)) {
      return {
        error: "Board oder Spalte wurde zwischenzeitlich gelöscht. Bitte neu wählen.",
      };
    }
    throw e;
  }
  revalidatePath("/admin/standorte");
  revalidatePath("/admin/finanzantraege-formular");
  revalidatePath("/");
  return { success: "Ziel gespeichert." };
}

export async function toggleLocationEnabledAction(
  locationId: number,
): Promise<State> {
  const user = await requireAdmin();
  if (!isDbId(locationId)) return { error: "Ungültiger Standort." };
  const [loc] = await db
    .select()
    .from(locations)
    .where(trashAnd(activeRows.locations, eq(locations.id, locationId)))
    .limit(1);
  if (!loc) return { error: "Standort nicht gefunden." };
  if (!loc.enabled && (!loc.targetBoardId || !loc.targetStatusId)) {
    return { error: "Erst Ziel-Board und Spalte festlegen, dann aktivieren." };
  }
  // Bedingtes UPDATE statt „gelesenen Stand zurückschreiben": Zwischen dem
  // SELECT oben und dem UPDATE kann ein zweiter Admin das Ziel entfernt (und
  // damit deaktiviert) haben — der Standort wäre danach aktiviert OHNE
  // Routingziel. `enabled` wird deshalb zusätzlich als Compare-and-Swap
  // geprüft, und beim Aktivieren muss das Ziel in derselben Anweisung noch
  // gesetzt sein.
  const geaendert = await db.transaction(async (tx) => {
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    if (!loc.enabled && loc.targetBoardId && loc.targetStatusId){
      // Ziel unter der Board-Sperre erneut prüfen (gelöscht, gesperrt, Spalte).
      const target=await lockRoutingTarget(tx, loc.targetBoardId, loc.targetStatusId, { applicationBoard: loc.module==="finance" });
      if("error" in target)return target;
      const targetBoard=target.board;
      const missing=await missingBoardFields(loc.targetBoardId,requiredLocationFieldKeys(loc.module,targetBoard),tx);
      if(missing.length)return {error:missingBoardFieldsMessage(missing)};
    }
    const updated = await tx
      .update(locations)
      .set({ enabled: !loc.enabled })
      .where(
        loc.enabled
          ? and(eq(locations.id, locationId), eq(locations.enabled, true))
          : and(
              eq(locations.id, locationId),
              eq(locations.enabled, false),
              eq(locations.targetBoardId, loc.targetBoardId!),
              eq(locations.targetStatusId, loc.targetStatusId!),
            ),
      )
      .returning({ id: locations.id });
    return updated;
  });
  revalidatePath("/admin/standorte");
  revalidatePath("/admin/finanzantraege-formular");
  revalidatePath("/");
  if("error" in geaendert)return geaendert;
  if (!geaendert.length) {
    return {
      error:
        "Der Standort wurde zwischenzeitlich geändert. Bitte die Seite neu laden.",
    };
  }
  return { success: loc.enabled ? "Deaktiviert." : "Aktiviert." };
}
