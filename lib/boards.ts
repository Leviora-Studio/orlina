// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { systemUserId } from "@/lib/system-user";
import { isLiveAdmin } from "@/lib/authz";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  boardArchive,
  boardCardFields,
  boardNumbering,
  boards,
  boardStatuses,
  boardTemplateStatuses,
  feedbackAreas,
  inventoryBoards,
  locations,
  users,
  type InventoryBoard, fiscalYears } from "@/lib/db/schema";
import { CARD_FIELD_KEYS, LEGACY_FINANCE_FIELD_KEYS, ATTACHMENT_FIELD_KEYS } from "@/lib/constants";

/** Spaltenrollen als Indizes in die (sortierten) Vorlagenspalten. */
export type TemplateRoleAssignment = {
  lock: number[]; receipt: number[]; amendment: number[];
  rejected?: number | null; withdrawn?: number | null; expired?: number | null; completed?: number | null; receipt_target?: number | null; resubmit?: number | null;
};

/** Vorbelegung aus den Rollen der Vorlagenspalten. */
export function templateRoleAssignment(columns: { role: string | null; isLockColumn: boolean; isReceiptTrigger: boolean; allowsAmendment: boolean }[]): TemplateRoleAssignment {
  const index = (role: string) => { const found = columns.findIndex((column) => column.role === role); return found >= 0 ? found : null; };
  const flags = (key: "isLockColumn" | "isReceiptTrigger" | "allowsAmendment") => columns.flatMap((column, i) => column[key] ? [i] : []);
  return { lock: flags("isLockColumn"), receipt: flags("isReceiptTrigger"), amendment: flags("allowsAmendment"), rejected: index("rejected"), withdrawn: index("withdrawn"), expired: index("expired"), completed: index("completed"), receipt_target: index("receipt_target"), resubmit: index("resubmit") };
}

// Standard-Spalten eines automatisch erzeugten Leihvorgang-Boards.
export const LOAN_BOARD_COLUMNS = [
  "Eingegangen",
  "In Prüfung",
  "Vertrag bereitgestellt",
  "Vertrag unterschrieben",
  "Ausleihe bestätigt",
  "in Ausleihe",
  "Zurückgegeben",
] as const;
const LOAN_ACTIVE_COLUMN = "in Ausleihe"; // → Gegenstand gilt als ausgeliehen
const LOAN_RETURNED_COLUMN = "Zurückgegeben"; // → Gegenstand wieder verfügbar
// „Vertrag einsenden" bewegt die Karte von der Quell- in die Ziel-Spalte —
// nur wenn sie in der Quell-Spalte steht (Prinzip wie der Quittungs-Von→Nach-Zug
// auf normalen Boards). So wird nie rückwärts/aus einer späteren Spalte bewegt.
export const LOAN_CONTRACT_PROVIDED_COLUMN = "Vertrag bereitgestellt"; // Quelle
export const LOAN_CONTRACT_SIGNED_COLUMN = "Vertrag unterschrieben"; // Ziel

/**
 * Legt das dedizierte Leihvorgang-Board („System-Board") eines Inventars an:
 * eigenes Kanban-Board mit fester Leih-Spaltenstruktur, als System-Board
 * markiert (boards.inventory_board_id) und mit dem Inventar verknüpft
 * (loan_board_id + Trigger-Spalten). Eigentümer = Inventar-Eigentümer.
 */
export async function createLoanBoardForInventory(
  inventoryBoard: InventoryBoard,
  name: string,
): Promise<number> {
  // Eine Transaktion unter Sperre der Inventarzeile: Gleichzeitiges Aktivieren legte sonst
  // zwei System-Boards an, von denen eines verwaist (und nicht einzeln löschbar) bliebe.
  return db.transaction(async (tx) => {
    const [inventory] = await tx
      .select({ id: inventoryBoards.id, ownerId: inventoryBoards.ownerId, name: inventoryBoards.name, loanBoardId: inventoryBoards.loanBoardId })
      .from(inventoryBoards)
      .where(trashAnd(activeRows.inventoryBoards, eq(inventoryBoards.id, inventoryBoard.id)))
      .for("update");
    if (!inventory) throw new BoardCreationError("Das Inventar ist nicht verfügbar.");
    if (inventory.loanBoardId != null) throw new BoardCreationError("Aufgabentracking ist bereits aktiv.");
    // Grundgerüst (Kartenfelder/Archiv/Nummerierung) wie ein normales Board.
    const boardId = await createBoardFromTemplate(
      inventory.ownerId,
      name,
      `Leihvorgänge – ${inventory.name}`,
      null,
      undefined,
      tx,
    );
    for (let i = 0; i < LOAN_BOARD_COLUMNS.length; i++) {
      await tx
        .insert(boardStatuses)
        .values({ boardId, name: LOAN_BOARD_COLUMNS[i], position: i });
    }
    const cols = await tx
      .select({ id: boardStatuses.id, name: boardStatuses.name })
      .from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, boardId)));
    const activeCol = cols.find((c) => c.name === LOAN_ACTIVE_COLUMN);
    const returnedCol = cols.find((c) => c.name === LOAN_RETURNED_COLUMN);

    await tx
      .update(boards)
      .set({ inventoryBoardId: inventory.id })
      .where(eq(boards.id, boardId));
    await tx
      .update(inventoryBoards)
      .set({
        loanBoardId: boardId,
        loanActiveStatusId: activeCol?.id ?? null,
        loanReturnedStatusId: returnedCol?.id ?? null,
      })
      .where(eq(inventoryBoards.id, inventory.id));
    return boardId;
  });
}

/** Fachliche, für Nutzer bestimmte Ablehnung beim Anlegen eines Boards. */
export class BoardCreationError extends Error {}

/**
 * Neues Board aus einem Template: kopiert dessen Spalten (inkl. Archiv-Trigger),
 * setzt aktuelle Kartenfelder sichtbar (ohne alte Einzelfelder für Finanzen)
 * und legt die (deaktivierte) Archiv-Zeile an.
 * Ohne (gültige) templateId entsteht ein Board ohne Spalten.
 */
export async function createBoardFromTemplate(
  ownerId: number,
  name: string,
  description: string | null,
  templateId: number | null,
  application?: { attachmentFields: string[]; fiscalYearId?: number | null; roles?: TemplateRoleAssignment; sessionVersion?: number },
  /** Optional: in einer bestehenden Transaktion anlegen (als Savepoint). */
  executor: Pick<typeof db, "select" | "transaction"> = db,
): Promise<number> {
  if (application) {
    const [creator] = await executor.select().from(users).where(eq(users.id, ownerId));
    if (!creator?.isActive || creator.role !== "admin") throw new BoardCreationError("Nur Administrationskonten dürfen Antragsboards erstellen.");
    const allowed = ["finance_request","annex_a","annex_b","student_card","receipts"];
    if (application.attachmentFields.some(key=>!allowed.includes(key)) || new Set(application.attachmentFields).size!==application.attachmentFields.length) throw new BoardCreationError("Ungültige Anhangstypen.");
  }
  const templateStatuses = templateId
    ? await executor
        .select()
        .from(boardTemplateStatuses)
        .where(trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, templateId)))
        .orderBy(asc(boardTemplateStatuses.position))
    : [];

  return executor.transaction(async (tx) => {
    // Admin-Rolle in der schreibenden Transaktion neu prüfen (FOR SHARE).
    if (application && !(await isLiveAdmin(tx, ownerId, application.sessionVersion))) {
      throw new BoardCreationError("Nur Administrationskonten dürfen Antragsboards erstellen.");
    }
    // Haushaltsjahr (Migration 0119): nur offene, nicht archivierte Jahre.
    if (application?.fiscalYearId != null) {
      const [year] = await tx.select().from(fiscalYears).where(eq(fiscalYears.id, application.fiscalYearId)).for("share");
      if (!year || year.archivedAt) throw new BoardCreationError("Bitte ein offenes Haushaltsjahr wählen.");
    }
    const [board] = await tx
      .insert(boards)
      // Boards of a fiscal year belong to the system, not to the creating admin (Migration 0120).
      .values({ name, description: description ?? null, ownerId: application?.fiscalYearId != null ? await systemUserId(tx) : ownerId, isApplicationBoard: !!application, attachmentFields: application?.attachmentFields ?? [], fiscalYearId: application?.fiscalYearId ?? null })
      .returning();

    // Spaltenrollen (Migration 0121): ausdrücklich bestätigte Zuordnung aus dem
    // Erstell-Dialog, sonst die Vorbelegung der Vorlage. Nur auf Antragsboards.
    const roles = application ? application.roles ?? templateRoleAssignment(templateStatuses) : null;
    const created: number[] = [];
    for (let index = 0; index < templateStatuses.length; index++) {
      const status = templateStatuses[index];
      const [row] = await tx.insert(boardStatuses).values({
        boardId: board.id,
        name: status.name,
        position: index,
        isArchiveTrigger: status.isArchiveTrigger,
        isLockColumn: !!roles?.lock.includes(index),
        isReceiptTrigger: !!roles?.receipt.includes(index),
        allowsAmendment: !!roles?.amendment.includes(index),
      }).returning({ id: boardStatuses.id });
      created.push(row.id);
    }
    if (roles) {
      const at = (index: number | null | undefined) => index != null && created[index] != null ? created[index] : null;
      await tx.update(boards).set({
        rejectedStatusId: at(roles.rejected), withdrawnStatusId: at(roles.withdrawn), expiredStatusId: at(roles.expired),
        completedStatusId: at(roles.completed), receiptToStatusId: at(roles.receipt_target), resubmitStatusId: at(roles.resubmit),
      }).where(eq(boards.id, board.id));
    }

    for (let i = 0; i < CARD_FIELD_KEYS.length; i++) {
      if (LEGACY_FINANCE_FIELD_KEYS.includes(CARD_FIELD_KEYS[i])) continue;
      if (ATTACHMENT_FIELD_KEYS.includes(CARD_FIELD_KEYS[i] as (typeof ATTACHMENT_FIELD_KEYS)[number]) && CARD_FIELD_KEYS[i] !== "other_pdfs" && !application?.attachmentFields.includes(CARD_FIELD_KEYS[i])) continue;
      await tx.insert(boardCardFields).values({
        boardId: board.id,
        fieldKey: CARD_FIELD_KEYS[i],
        visible: true,
        position: i,
      });
    }

    await tx.insert(boardArchive).values({ boardId: board.id, enabled: false });
    await tx.insert(boardNumbering).values({ boardId: board.id });
    return board.id;
  });
}

/** Standort, der dieses Board (oder eine seiner Spalten) als Ziel nutzt — Löschschutz. */
export async function locationReferencingBoard(boardId: number) {
  const rows = await db
    .select({ id: locations.id, name: locations.name })
    .from(locations)
    .where(trashAnd(activeRows.locations, eq(locations.targetBoardId, boardId)))
    .limit(1);
  return rows[0];
}

/** Feedback-Bereich, der dieses Board als Ziel nutzt — Löschschutz wie beim Standort. */
export async function feedbackAreaReferencingBoard(boardId: number) {
  const rows = await db
    .select({ id: feedbackAreas.id, name: feedbackAreas.name })
    .from(feedbackAreas)
    .where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.targetBoardId, boardId)))
    .limit(1);
  return rows[0];
}
