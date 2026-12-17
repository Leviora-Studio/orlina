// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import {and,eq,isNull,sql} from "drizzle-orm";
import {db} from "@/lib/db";
import {boards,boardStatuses,boardCardFields,cards,cardActivity,meetingAreas,meetingTopics,cardMeetingLinks,type User} from "@/lib/db/schema";
import {canAccessBoard} from "@/lib/authz";
import {MeetingError} from "./access";
import {berlinInputDate} from "./validation";
import {doneSinceForStatus} from "@/lib/done-archive";
import {applyStatusTriggerAssignments} from "@/lib/trigger-assignments";
import {maybeArchive} from "@/lib/archive";
type Tx=Parameters<Parameters<typeof db.transaction>[0]>[0];
export type FinancialMove={cardId:number;targetId:number;moved:boolean};
/** Existing financial occurrences use the same card side effects when planned again. */
export async function scheduleFinancialCard(tx:Tx,user:User,cardId:number,meeting:{id?:number;areaId:number;startsAt:Date|null},parentId?:number|null):Promise<FinancialMove>{
 if(parentId!=null){const [parent]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,parentId)));if(!parent?.isFinanceTopic||parent.transferred||!["scheduled","treated"].includes(parent.state))throw new MeetingError("Bitte zuerst den Finanzanträge-Haupt-TOP einplanen.");}
 if(!meeting.startsAt)throw new MeetingError("Bitte zuerst das Sitzungsdatum festlegen.");
 const [area]=await tx.select().from(meetingAreas).where(eq(meetingAreas.id,meeting.areaId)).for("share");
 const [board]=area?.financeBoardId==null?[]:await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id,area.financeBoardId))).for("share");
 if(!board||board.inventoryBoardId!=null||!await canAccessBoard(user,board,"write",tx))throw new MeetingError("Zum Einplanen ist Schreibzugriff auf das verknüpfte Antragsboard erforderlich.");
 const [target]=area.financeTargetStatusId==null?[]:await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id,area.financeTargetStatusId),eq(boardStatuses.boardId,board.id)))).for("share");
 if(!target)throw new MeetingError("Bitte in den Bereichseinstellungen eine gültige Zielspalte hinterlegen.");
 const [card]=await tx.select().from(cards).where(trashAnd(activeRows.cards, and(eq(cards.id,cardId),eq(cards.boardId,board.id),isNull(cards.archivedAt)))).for("update");
 if(!card)throw new MeetingError("Die Finanzantragskarte ist nicht mehr im verknüpften Board verfügbar.");
 const moved=card.statusId!==target.id;
 const [last]=moved?await tx.select({position:sql<number>`coalesce(max(${cards.position}),-1)+1`}).from(cards).where(trashAnd(activeRows.cards, and(eq(cards.boardId,board.id),eq(cards.statusId,target.id),isNull(cards.archivedAt)))):[];
 const [field]=await tx.select({visible:boardCardFields.visible}).from(boardCardFields).where(and(eq(boardCardFields.boardId,board.id),eq(boardCardFields.fieldKey,"meeting")));
 await tx.update(cards).set({...(moved?{statusId:target.id,position:last.position,...(card.lockedAt?{}:{resubmittedAt:null}),doneSince:doneSinceForStatus(effectiveDoneStatusId(board),target.id,card.doneSince)}:{}),...(!card.lockedAt&&field?.visible?{meeting:berlinInputDate(meeting.startsAt).slice(0,10)}:{}),updatedAt:new Date()}).where(eq(cards.id,card.id));
 if(moved){const [source]=await tx.select({name:boardStatuses.name}).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.id,card.statusId)));await tx.insert(cardActivity).values({cardId:card.id,userId:user.id,type:"status",detail:`${source?.name??"?"} → ${target.name} (Sitzungsplanung)`});}
 if(meeting.id!=null)await tx.insert(cardMeetingLinks).values({cardId:card.id,meetingId:meeting.id,updatedBy:user.id}).onConflictDoUpdate({target:cardMeetingLinks.cardId,set:{meetingId:meeting.id,updatedBy:user.id,revision:sql`${cardMeetingLinks.revision}+1`}});
 return {cardId:card.id,targetId:target.id,moved};
}
export async function finishFinancialMove(move:FinancialMove|undefined){if(move?.moved){await applyStatusTriggerAssignments(move.cardId,move.targetId);await maybeArchive(move.cardId);}if(move){const {syncCardCashbookDocuments}=await import("@/lib/cashbook/documents");await syncCardCashbookDocuments(move.cardId);}}
