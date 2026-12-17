// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { moveToTrash } from "@/lib/trash";
import { TrashError } from "@/lib/trash-error";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";

import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { feedbackAreas } from "@/lib/db/schema";
import { FEEDBACK_REQUIRED_CARD_FIELD_KEYS } from "@/lib/constants";
import { lockRoutingTarget, missingBoardFields, missingBoardFieldsMessage } from "@/lib/location-board-fields";
import { requireAdmin } from "@/lib/auth";
import { isLiveAdmin } from "@/lib/authz";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/db-errors";
import { sanitizeSingleLine } from "@/lib/text";

/**
 * Verwaltung der Feedback-Bereiche (Admin-Reiter „Umfragen").
 *
 * Fachlich identisch zum Standort-Routing der Anträge
 * (`app/admin/standorte/actions.ts`) — bewusst als eigene, parallele Aktionen,
 * damit die funktionierende Standortverwaltung nicht umgebaut werden muss.
 * JEDE Aktion prüft `requireAdmin()`.
 */
export type State = { error?: string; success?: string };

// sanitizeSingleLine statt nur trim: NUL im Namen ließe sonst den INSERT mit
// einem pg-Fehler (500) scheitern, und Zero-Width-Namen wirkten „nicht leer".
const nameSchema = z.object({
  name: z
    .preprocess(sanitizeSingleLine, z.string())
    .pipe(z.string().min(1, "Name erforderlich.").max(80)),
});

export async function createFeedbackAreaAction(
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const exists = await tx
        .select({ id: feedbackAreas.id })
        .from(feedbackAreas)
        .where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.name, parsed.data.name)))
        .limit(1);
      if (exists.length) return { error: "Bereichs-Name bereits vergeben." };

      const [row] = await tx
        .select({ m: max(feedbackAreas.position) })
        .from(feedbackAreas).where(activeRows.feedbackAreas);
      await tx.insert(feedbackAreas).values({
        name: parsed.data.name,
        enabled: false,
        position: (row?.m ?? -1) + 1,
      });
      return { success: `Bereich „${parsed.data.name}" angelegt.` };
    });
    if (res.error) return res;
  } catch (e) {
    // Wie bei den Standorten: Die Prüfung oben sieht einen gleichzeitig
    // angelegten Datensatz noch nicht, der UNIQUE-Index schon.
    if (isUniqueViolation(e)) {
      return { error: "Bereichs-Name bereits vergeben." };
    }
    throw e;
  }
  revalidatePath("/admin/umfragen");
  return { success: `Bereich „${parsed.data.name}" angelegt.` };
}

/**
 * Manipulierte RPC-Argumente dürfen keinen pg-Fehler (500) auslösen: Eine
 * gebundene Action-ID landet ungeprüft in der WHERE-Klausel, und ein
 * Nicht-Integer lässt PostgreSQL den Vergleich abweisen. Gleiches Muster wie in
 * `app/intern/board/[id]/einstellungen/actions.ts`.
 */
const isValidId = (id: number): boolean => Number.isInteger(id) && id > 0;

export async function renameFeedbackAreaAction(
  areaId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isValidId(areaId)) return { error: "Ungültiger Bereich." };
  const parsed = nameSchema.safeParse({ name: formData.get("name") });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Ungültig." };
  }
  // Bereits eingereichtes Feedback behält seinen Bereichsnamen: der Snapshot in
  // feedback_submissions.area_name wird bewusst NICHT mitgeändert.
  try {
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const [current] = await tx
        .select({ id: feedbackAreas.id })
        .from(feedbackAreas)
        .where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.id, areaId)))
        .for("update");
      if (!current) return { error: "Bereich nicht gefunden." };
      const clash = await tx
        .select({ id: feedbackAreas.id })
        .from(feedbackAreas)
        .where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.name, parsed.data.name)))
        .limit(1);
      if (clash[0] && clash[0].id !== areaId) {
        return { error: "Bereichs-Name bereits vergeben." };
      }
      await tx
        .update(feedbackAreas)
        .set({ name: parsed.data.name })
        .where(eq(feedbackAreas.id, areaId));
      return { success: "Umbenannt." };
    });
    if (res.error) return res;
  } catch (e) {
    if (isUniqueViolation(e)) {
      return { error: "Bereichs-Name bereits vergeben." };
    }
    throw e;
  }
  revalidatePath("/admin/umfragen");
  return { success: "Umbenannt." };
}

export async function deleteFeedbackAreaAction(areaId: number, confirmation?: unknown): Promise<{ error?: string } | void> {
  const user=await requireAdmin();
  try { await moveToTrash(user, "feedback", areaId, confirmation); }
  catch(error) { return {error:error instanceof TrashError ? error.message : "Verschieben in den Papierkorb fehlgeschlagen."}; }
  revalidatePath("/admin/umfragen"); revalidatePath("/intern", "layout"); revalidatePath("/");
}

export async function setFeedbackAreaTargetAction(
  areaId: number,
  _prev: State,
  formData: FormData,
): Promise<State> {
  const user = await requireAdmin();
  if (!isValidId(areaId)) return { error: "Ungültiger Bereich." };
  // „Kein Ziel gewählt" (leer) und „ungültiger Wert" (NaN/Nachkommastellen)
  // strikt trennen: `Number("abc")` ist NaN und damit falsy — ein kaputter
  // Wert hätte sonst STILL das Routing entfernt und den Bereich deaktiviert.
  const boardStr = String(formData.get("boardId") ?? "").trim();
  const statusStr = String(formData.get("statusId") ?? "").trim();

  if (!boardStr) {
    // Ohne Ziel gibt es nichts zu routen → Bereich zwangsweise deaktivieren.
    const res = await db.transaction(async (tx): Promise<State> => {
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      await tx
        .update(feedbackAreas)
        .set({ targetBoardId: null, targetStatusId: null, enabled: false })
        .where(and(activeRows.feedbackAreas, eq(feedbackAreas.id, areaId)));
      return { success: "Ziel entfernt (Bereich deaktiviert)." };
    });
    if (res.error) return res;
    revalidatePath("/admin/umfragen");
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
  // Wie beim Standort-Routing: Leih-System-Boards und gesperrte Boards scheiden
  // als Ziel aus; geprüft unter der Board-Sperre (Begründung in
  // app/admin/standorte/actions.ts).
  try {
    const result=await db.transaction(async tx=>{
      if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
      const [current] = await tx.select({ id: feedbackAreas.id }).from(feedbackAreas).where(and(activeRows.feedbackAreas, eq(feedbackAreas.id, areaId))).for("update");
      if (!current) return { error: "Bereich nicht gefunden." };
      const target=await lockRoutingTarget(tx,boardId,statusId);
      if("error" in target)return target;
      const missing=await missingBoardFields(boardId,FEEDBACK_REQUIRED_CARD_FIELD_KEYS,tx);
      if(missing.length)return {error:missingBoardFieldsMessage(missing)};
      await tx.update(feedbackAreas).set({targetBoardId:boardId,targetStatusId:statusId}).where(eq(feedbackAreas.id,areaId));
    });
    if(result?.error)return result;
  } catch (e) {
    // Board/Spalte wurde zwischen Prüfung und UPDATE gelöscht (RESTRICT-FK).
    if (isForeignKeyViolation(e)) {
      return {
        error: "Board oder Spalte wurde zwischenzeitlich gelöscht. Bitte neu wählen.",
      };
    }
    throw e;
  }
  revalidatePath("/admin/umfragen");
  return { success: "Ziel gespeichert." };
}

export async function toggleFeedbackAreaEnabledAction(
  areaId: number,
): Promise<State> {
  const user = await requireAdmin();
  if (!isValidId(areaId)) return { error: "Ungültiger Bereich." };
  const [area] = await db
    .select()
    .from(feedbackAreas)
    .where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.id, areaId)))
    .limit(1);
  if (!area) return { error: "Bereich nicht gefunden." };
  if (!area.enabled && (!area.targetBoardId || !area.targetStatusId)) {
    return { error: "Erst Ziel-Board und Spalte festlegen, dann aktivieren." };
  }
  // Bedingtes UPDATE (Begründung siehe app/admin/standorte/actions.ts): Sonst
  // ließe sich ein Bereich aktivieren, dem ein zweiter Admin gerade das
  // Routingziel entzogen hat.
  const geaendert = await db.transaction(async tx=>{
    if (!(await isLiveAdmin(tx, user.id, user.sessionVersion))) return { error: "Fehlende Berechtigung." };
    if(!area.enabled&&area.targetBoardId&&area.targetStatusId){
      const target=await lockRoutingTarget(tx,area.targetBoardId,area.targetStatusId);
      if("error" in target)return target;
      const missing=await missingBoardFields(area.targetBoardId,FEEDBACK_REQUIRED_CARD_FIELD_KEYS,tx);
      if(missing.length)return {error:missingBoardFieldsMessage(missing)};
    }
    return tx.update(feedbackAreas)
    .set({ enabled: !area.enabled })
    .where(
      area.enabled
        ? and(eq(feedbackAreas.id, areaId), eq(feedbackAreas.enabled, true))
        : and(
            eq(feedbackAreas.id, areaId),
            eq(feedbackAreas.enabled, false),
            eq(feedbackAreas.targetBoardId,area.targetBoardId!),
            eq(feedbackAreas.targetStatusId,area.targetStatusId!),
          ),
    )
    .returning({ id: feedbackAreas.id });
  });
  if("error" in geaendert)return geaendert;
  revalidatePath("/admin/umfragen");
  if (!geaendert.length) {
    return {
      error:
        "Der Bereich wurde zwischenzeitlich geändert. Bitte die Seite neu laden.",
    };
  }
  return { success: area.enabled ? "Deaktiviert." : "Aktiviert." };
}
