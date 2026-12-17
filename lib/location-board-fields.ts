// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardCardFields, boards, boardStatuses, locations, feedbackAreas, type Board } from "@/lib/db/schema";
import { boardRoleIssues } from "@/lib/application-board-roles";
import { APPLICATION_BOARD_CARD_FIELD_KEYS, APPLICATION_REQUIRED_CARD_FIELD_KEYS, FEEDBACK_REQUIRED_CARD_FIELD_KEYS, INVENTORY_REQUIRED_CARD_FIELD_KEYS, CARD_FIELD_LABELS, type CardFieldKey } from "@/lib/constants";
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Routing and field settings serialize on the same board, including inactive routes. */
export async function lockLocationBoard(tx: Transaction, boardId: number) {
 await tx.select({id:boards.id}).from(boards).where(trashAnd(activeRows.boards, eq(boards.id,boardId))).for("update");
}
/**
 * Sperrt das Ziel-Board einer öffentlichen Formular-Zuordnung (Standort/Umfrage)
 * und prüft Board und Spalte unter dieser Sperre: aktiv (nicht im Papierkorb),
 * nicht gesperrt (`closed_at`), kein Leih-System-Board, bei Bedarf ein
 * Antragsboard, und die Spalte gehört aktiv zu diesem Board. Dieselbe Sperre wie
 * `lockLocationBoard`, damit Routing, Feldeinstellungen und Löschen serialisiert sind.
 */
export async function lockRoutingTarget(tx: Transaction, boardId: number, statusId: number, opts: { applicationBoard?: boolean } = {}): Promise<{ board: Board } | { error: string }> {
 const [board]=await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id,boardId))).for("update");
 if(!board)return {error:"Ungültiges Ziel-Board."};
 if(board.closedAt)return {error:"Gesperrte Boards können kein Ziel sein. Bitte ein offenes Board wählen."};
 if(board.inventoryBoardId!=null)return {error:"Leihvorgang-Boards können kein Ziel sein — sie werden über das Inventar verwaltet. Bitte ein normales Board wählen."};
 if(opts.applicationBoard&&!board.isApplicationBoard)return {error:"Im Finanzanträge-Formular sind nur Antragsboards als Ziel erlaubt."};
 const [status]=await tx.select({id:boardStatuses.id}).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id,statusId),eq(boardStatuses.boardId,boardId)))).limit(1);
 if(!status)return {error:"Die Spalte gehört nicht zum gewählten Board."};
 // Das Antragsportal braucht vollständige Pflichtspalten (Sperre, Abgelehnt, Zurückgezogen, …).
 if(opts.applicationBoard){const issues=await boardRoleIssues(board,tx);if(issues.length)return {error:`Für dieses Antragsboard fehlen Pflichtspalten: ${issues.join(" ")}`};}
 return {board};
}
/** Pflichtfelder eines Standort-Ziels: im Finanzanträge-Modul nur eingerichtete Dateibereiche. */
export function requiredLocationFieldKeys(module:string,board:Pick<Board,"attachmentFields">):readonly string[]{
 return module==="finance"?APPLICATION_REQUIRED_CARD_FIELD_KEYS.filter(key=>!["finance_request","student_card"].includes(key)||board.attachmentFields==null||board.attachmentFields.includes(key)):APPLICATION_REQUIRED_CARD_FIELD_KEYS;
}
/** Felder, die auf diesem Board nicht abschaltbar sind: Antragsboards und zugeordnete Standorte, Umfragen oder Inventare. */
export async function getLocationRequiredFieldKeys(boardId:number,reader:Transaction|typeof db=db):Promise<readonly string[]>{
 const linkedLocations=await reader.select({id:locations.id,module:locations.module}).from(locations).where(trashAnd(activeRows.locations, eq(locations.targetBoardId,boardId)));
 const [feedback]=await reader.select({id:feedbackAreas.id}).from(feedbackAreas).where(trashAnd(activeRows.feedbackAreas, eq(feedbackAreas.targetBoardId,boardId))).limit(1);
 const [board]=await reader.select({inventoryBoardId:boards.inventoryBoardId,attachmentFields:boards.attachmentFields,isApplicationBoard:boards.isApplicationBoard}).from(boards).where(trashAnd(activeRows.boards, eq(boards.id,boardId)));
 return [...new Set([...linkedLocations.flatMap(location=>APPLICATION_REQUIRED_CARD_FIELD_KEYS.filter(key=>location.module!=="finance"||!["finance_request","student_card"].includes(key)||board?.attachmentFields==null||board.attachmentFields.includes(key))),...(feedback?FEEDBACK_REQUIRED_CARD_FIELD_KEYS:[]),...(board?.inventoryBoardId!=null?INVENTORY_REQUIRED_CARD_FIELD_KEYS:[]),...(board?.isApplicationBoard?APPLICATION_BOARD_CARD_FIELD_KEYS:[])])];
}
export async function missingBoardFields(boardId:number,required:readonly string[],reader:Transaction|typeof db=db){
 const fields=await reader.select({key:boardCardFields.fieldKey}).from(boardCardFields).where(and(eq(boardCardFields.boardId,boardId),eq(boardCardFields.visible,true)));
 return required.filter(key=>!fields.some(field=>field.key===key));
}
export function missingBoardFieldsMessage(keys:readonly string[]){
 return `Bitte zuerst folgende Pflichtfelder in den Boardeinstellungen aktivieren: ${keys.map(key=>CARD_FIELD_LABELS[key as CardFieldKey]??key).join(", ")}.`;
}
