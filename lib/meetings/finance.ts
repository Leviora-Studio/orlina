// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardStatuses, cards, meetingAreas, meetingTopics, meetingTopicCards, type User } from "@/lib/db/schema";
import { canAccessBoard, canManageBoard, getBoardById, lockLiveBoardWriter } from "@/lib/authz";
import { canManageArea, canManageMeeting, requireArea, lockAreaSettings, requireTopic, MeetingError } from "./access";
import {getVisibleFieldKeys} from "@/lib/board-fields";
import {sanitizeMultiLine} from "@/lib/text";
import {validFinanceMotion} from "./finance-motion";
import { requireMeetingRevision, touchMeeting } from "./service";
import { scheduleFinancialCard,finishFinancialMove } from "./finance-status";

export async function saveFinanceConfiguration(user:User,areaId:number,boardId:number|null,sourceIds:number[],targetId:number|null,motionTemplate?:string) {
  const previous=await requireArea(user,areaId,"settings");
  if(sourceIds.length>200||sourceIds.some(id=>!Number.isSafeInteger(id)||id<1)||new Set(sourceIds).size!==sourceIds.length)throw new MeetingError("Ungültige Spaltenauswahl.");
  if(boardId!=null&&(!Number.isSafeInteger(boardId)||boardId<1||boardId>2147483647))throw new MeetingError("Die Anbindung erfordert Verwaltungsrechte auf dem Antragsboard.");
  // Authorize the board before reading its field configuration, so the placeholder check is no oracle for foreign boards.
  const board=boardId==null?null:await getBoardById(boardId);
  if(boardId!=null&&(!board||board.inventoryBoardId!=null||!await canManageBoard(user,board)))throw new MeetingError("Die Anbindung erfordert Verwaltungsrechte auf dem Antragsboard.");
  const template=motionTemplate===undefined?undefined:sanitizeMultiLine(motionTemplate);
  const visible = board == null ? new Set<string>() : await getVisibleFieldKeys(board.id);
  if (board?.isApplicationBoard) visible.add("planned_budget");
  // Ohne verknüpftes Antragsboard sind nur immer-öffentliche Platzhalter (z. B. {{title}}) zulässig;
  // eine bereits unverändert gespeicherte Vorlage darf bei unveränderter Board-Anbindung bleiben.
  const unchangedBindingAndTemplate = template === previous.financeMotionTemplate && boardId === previous.financeBoardId;
  if(template!==undefined && !unchangedBindingAndTemplate && !validFinanceMotion(template, visible)) {
    throw new MeetingError("Bitte höchstens 10.000 Zeichen und nur verfügbare Kartenfeld-Platzhalter verwenden.");
  }
  if(boardId!=null) {
    const statuses=await db.select({id:boardStatuses.id}).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId,boardId)));
    if(targetId==null||![...sourceIds,targetId].every(id=>statuses.some(s=>s.id===id)))throw new MeetingError("Bitte gültige Quellspalten und eine Zielspalte des Antragsboards wählen.");
  }
  await db.transaction(async tx=>{
  await lockAreaSettings(tx,user,areaId);
  await tx.update(meetingAreas).set({...(template!==undefined?{financeMotionTemplate:template}:{}),financeBoardId:boardId,financeSourceStatusIds:boardId==null?[]:sourceIds,financeTargetStatusId:boardId==null?null:targetId}).where(eq(meetingAreas.id,areaId));
  });
}
export async function markFinanceTopic(user:User,topicId:number,enabled:boolean,revision:number) {
  const validRevision=requireMeetingRevision(revision);
  const {topic,meeting}=await requireTopic(user,topicId,true);
  if(topic.isMiscellaneous)throw new MeetingError("Sonstiges bleibt der letzte öffentliche TOP und kann nicht als Finanzanträge-TOP markiert werden.");
  if(!meeting||topic.parentId!=null||topic.isFinanceItem)throw new MeetingError("Bitte einen Haupt-TOP dieser Sitzung auswählen.");
  if(enabled&&!["scheduled","treated"].includes(topic.state))throw new MeetingError("Bitte den Haupt-TOP zuerst einplanen.");
  await db.transaction(async tx=>{
    const {live,area}=await touchMeeting(tx,meeting.id,validRevision,true,{user,mode:"write"});
    const rows=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,meeting.id)));
    // Vertrauliche TOPs bleiben für Personen ohne Verwaltungsrecht unerwähnt (Meldung wie bei fehlendem Zugriff).
    const manage=canManageArea(live!,area!);
    const otherFinance=rows.filter(t=>t.isFinanceTopic&&!t.transferred&&t.id!==topicId);
    if(enabled&&otherFinance.length)throw new MeetingError(!manage&&otherFinance.every(t=>t.confidential)?"Kein Zugriff.":"Diese Sitzung hat bereits einen Finanzanträge-TOP. Bitte dort die Markierung zuerst entfernen.");
    const plannedItems=rows.filter(t=>t.parentId===topicId&&t.isFinanceItem);
    if(!enabled&&plannedItems.length)throw new MeetingError(!manage&&plannedItems.every(t=>t.confidential)?"Kein Zugriff.":"Bitte zuerst die eingeplanten Finanzanträge aus diesem TOP entfernen.");
    await tx.update(meetingTopics).set({isFinanceTopic:enabled}).where(eq(meetingTopics.id,topicId));
  });
}
export async function financeCandidates(user:User,topicId:number) {
  const {topic,meeting}=await requireTopic(user,topicId,true);
  if(!meeting||!topic.isFinanceTopic)return [];
  const area=await requireArea(user,meeting.areaId);
  const board=area.financeBoardId==null?null:await getBoardById(area.financeBoardId);
  if(!board||!await canAccessBoard(user,board,"write"))return [];
  // Vertraulich eingeplante Karten (auch geerbt vom Haupt-TOP) bleiben für Personen ohne Verwaltungsrecht in der Liste (kein Hinweis auf sie).
  const allTopics=await db.select({id:meetingTopics.id,parentId:meetingTopics.parentId,financeCardId:meetingTopics.financeCardId,confidential:meetingTopics.confidential,transferred:meetingTopics.transferred}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,meeting.id)));
  const byId=new Map(allTopics.map(t=>[t.id,t]));
  const manage=canManageMeeting(user,meeting);
  const excluded=allTopics.flatMap(t=>{
    if(t.transferred||t.financeCardId==null)return [];
    const confidential=t.confidential||(t.parentId!=null&&!!byId.get(t.parentId)?.confidential);
    return !manage&&confidential?[]:[t.financeCardId];
  });
  return db.select({id:cards.id,title:cards.title,number:sql<string|null>`case when exists(select 1 from board_card_fields f where f.board_id=${board.id} and f.field_key='number' and f.visible) then ${cards.number} else null end`}).from(cards).where(trashAnd(activeRows.cards, and(eq(cards.boardId,board.id),isNull(cards.archivedAt),area.financeSourceStatusIds.length?inArray(cards.statusId,area.financeSourceStatusIds):undefined,excluded.length?notInArray(cards.id,excluded):undefined))).orderBy(asc(cards.position),asc(cards.id));
}
/** Meeting revision, duplicate check, TOP and card status/date are committed together. */
export async function planFinanceCard(user:User,topicId:number,cardId:number,revision:number) {
  const validRevision=requireMeetingRevision(revision);
  const {topic,meeting}=await requireTopic(user,topicId,true);
  if(!meeting||!topic.isFinanceTopic||!["scheduled","treated"].includes(topic.state))throw new MeetingError("Bitte einen eingeplanten Finanzanträge-TOP wählen.");
  if(!meeting.startsAt)throw new MeetingError("Bitte zuerst das Sitzungsdatum festlegen.");
  const result=await db.transaction(async tx=>{
    const {live,area,meeting:liveMeeting}=await touchMeeting(tx,meeting.id,validRevision,true,{user,mode:"write"});
    const [parent]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,topicId)));
    if(!parent?.isFinanceTopic||parent.parentId!=null||!["scheduled","treated"].includes(parent.state))throw new MeetingError("Der Finanzanträge-TOP wurde geändert. Bitte neu laden.");
    if(parent.confidential&&!canManageArea(live!,area!))throw new MeetingError("Kein Zugriff.");
    const liveBoard=area?.financeBoardId==null?null:await lockLiveBoardWriter(tx,live!.id,area.financeBoardId,area.financeBoardId,user.sessionVersion);
    const board=liveBoard?.board;
    if(!board||board.inventoryBoardId!=null)throw new MeetingError("Zum Einplanen ist Schreibzugriff auf das Antragsboard erforderlich.");
    const [target]=area!.financeTargetStatusId==null?[]:await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id,area!.financeTargetStatusId),eq(boardStatuses.boardId,board.id)))).for("share");
    if(!target)throw new MeetingError("Bitte in den Bereichseinstellungen eine gültige Zielspalte hinterlegen.");
    const [card]=await tx.select().from(cards).where(trashAnd(activeRows.cards, and(eq(cards.id,cardId),eq(cards.boardId,board.id),isNull(cards.archivedAt)))).for("update");
    if(!card||(area!.financeSourceStatusIds.length&&!area!.financeSourceStatusIds.includes(card.statusId)))throw new MeetingError("Diese Karte ist nicht aus einer freigegebenen Quellspalte verfügbar.");
    const [existing]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, and(eq(meetingTopics.meetingId,meeting.id),eq(meetingTopics.financeCardId,card.id),eq(meetingTopics.transferred,false))));
    if(existing){
      const [existingParent]=existing.parentId==null?[]:await tx.select({confidential:meetingTopics.confidential}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,existing.parentId)));
      const effectiveConfidential=existing.confidential||!!existingParent?.confidential;
      throw new MeetingError(effectiveConfidential&&!canManageArea(live!,area!)?"Kein Zugriff.":"Diese Karte ist in der Sitzung bereits eingeplant.");
    }
    const [max]=await tx.select({position:sql<number>`coalesce(max(${meetingTopics.position}),-1)+1`}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,meeting.id)));
    const [created]=await tx.insert(meetingTopics).values({meetingId:meeting.id,parentId:topicId,section:parent.section,confidential:parent.confidential,title:"Finanzantrag",motion:area!.financeMotionTemplate,isFinanceItem:true,financeCardId:card.id,state:"scheduled",kind:"decision",createdBy:live!.id,position:max.position}).returning({id:meetingTopics.id});
    await tx.insert(meetingTopicCards).values({topicId:created.id,cardId:card.id});
    const move=await scheduleFinancialCard(tx,live!,card.id,liveMeeting,topicId);
    return {id:created.id,...move};
  });
  await finishFinancialMove(result);
  return result.id;
}
