// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardCardFields, boards } from "@/lib/db/schema";

/**
 * Die am Board AKTIVIERTEN (sichtbaren) Kartenfeld-Schlüssel. Maßgeblich dafür,
 * welche optionalen Felder bearbeitet werden dürfen — in der Web-UI (nur
 * sichtbare Felder werden gerendert/gespeichert) UND in der REST-API, damit die
 * API nie mehr erlaubt als die Web-App.
 */
export async function getVisibleFieldKeys(
  boardId: number,
  reader: Pick<typeof db, "select"> = db,
): Promise<Set<string>> {
  const rows = await reader
    .select({ fieldKey: boardCardFields.fieldKey })
    .from(boardCardFields)
    .where(
      and(eq(boardCardFields.boardId, boardId), eq(boardCardFields.visible, true)),
    );
  const visible = new Set(rows.map((r) => r.fieldKey));
  const [board] = await reader.select({attachmentFields:boards.attachmentFields}).from(boards).where(trashAnd(activeRows.boards, eq(boards.id,boardId)));
  if (board && (board.attachmentFields == null || board.attachmentFields.includes("receipts"))) visible.add("receipts");
  return visible;
}

/** Per-call cache for projections spanning many cards of few boards. */
export function visibleFieldKeysLoader(): (boardId: number) => Promise<Set<string>> {
  const cache = new Map<number, Promise<Set<string>>>();
  return (boardId) => {
    let keys = cache.get(boardId);
    if (!keys) { keys = getVisibleFieldKeys(boardId); cache.set(boardId, keys); }
    return keys;
  };
}

/**
 * Abbildung API-Eingabefeld → board_card_fields-Schlüssel. Felder ohne Eintrag
 * (title, statusId, position, archived) sind keine optionalen Board-Felder:
 * Titel/Status/Position sind Kern-Operationen jedes Mitglieds; `archived` wird
 * separat geprüft (nur `false` = Wiederherstellen ist zulässig, das darf — wie
 * im Web-Archiv — jedes Board-Mitglied; manuelles Archivieren kann niemand).
 */
export const API_FIELD_TO_KEY: Record<string, string> = {
  applicant: "applicant",
  budgetTitle: "budget_title",
  requestedAmountCents: "requested_amount",
  number: "number",
  creatorUserId: "creator",
  assigneeUserIds: "assignee",
  deadline: "deadline",
  meeting: "meeting",
  decisionRef: "decision_ref",
  instructionDate: "instruction_date",
  transferDate: "transfer_date",
  approvedAmountCents: "approved_amount",
  actualAmountCents: "actual_amount",
  priorityId: "priority",
  accountId: "account",
  notes: "notes",
  applicantNote: "applicant_note",
};
