// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards, cards, cardActivity, cardMeetingLinks, meetingAreas, meetings, meetingTopics, meetingTopicCards, users, type User } from "@/lib/db/schema";
import { canAccessBoard } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { activeRows } from "@/lib/trash-visibility";
import { accessibleMeetings, canManageMeeting, meetingAccessLevel, requireMeeting } from "./access";
import { validFinanceMotion } from "./finance-motion";
import { touchMeeting } from "./service";
import { berlinInputDate } from "./validation";
import { scheduleFinancialCard, finishFinancialMove, type FinancialMove } from "./finance-status";
import { syncCardCashbookDocuments } from "@/lib/cashbook/documents";

export async function meetingOptions(user:User) {
  return (await accessibleMeetings(user)).map(m=>({id:m.id,label:`${m.committee} · ${m.title}${m.startsAt?` · ${berlinInputDate(m.startsAt).slice(0,10).split("-").reverse().join(".")}`:" · Termin offen"}${m.state==="closed"?" · abgeschlossen":""}`}));
}
export async function cardMeetingInfo(user:User,cardId:number) {
  const [link]=await db.select().from(cardMeetingLinks).where(eq(cardMeetingLinks.cardId,cardId));
  if(!link?.meetingId)return {id:null,label:null,revision:link?.revision??-1};
  const meeting=await requireMeeting(user,link.meetingId).catch(()=>null);
  return {id:meeting?.id??null,label:meeting?`${meeting.committee} · ${meeting.title}`:"Verknüpfte Sitzung (kein Zugriff)",revision:link.revision};
}
/** A board writer may perform exactly this financial agenda operation with meeting read access.
 * Area -> meeting -> board -> card order matches the existing finance planner. */
export async function linkCardMeeting(user:User,cardId:number,meetingId:number|null,revision:number) {
  if(meetingId!==null&&(!Number.isSafeInteger(meetingId)||meetingId<1))throw new Error("Bitte eine gültige Sitzung auswählen.");
  const [source]=await db.select({card:cards,board:boards}).from(cards).innerJoin(boards,eq(boards.id,cards.boardId)).where(and(activeRows.cards,eq(cards.id,cardId)));
  if(!source?.board.isApplicationBoard||!await canAccessBoard(user,source.board,"write")||!(await getVisibleFieldKeys(source.board.id)).has("meeting"))throw new Error("Kein Schreibzugriff auf das Sitzungsfeld.");
  const target=meetingId==null?null:await requireMeeting(user,meetingId);
  const previous=await db.select().from(cardMeetingLinks).where(eq(cardMeetingLinks.cardId,cardId));
  const oldMeetingId=previous[0]?.meetingId;
  let move:FinancialMove|undefined;
  await db.transaction(async tx=>{
    const ids=[...new Set([oldMeetingId,target?.id].filter((id):id is number=>id!=null))].sort((a,b)=>a-b);
    const affected=ids.length?await tx.select({id:meetings.id,areaId:meetings.areaId}).from(meetings).where(sql`${meetings.id} in (${sql.join(ids.map(id=>sql`${id}`),sql`,`)})`):[];
    for(const areaId of [...new Set(affected.map(m=>m.areaId))].sort((a,b)=>a-b))await tx.select().from(meetingAreas).where(eq(meetingAreas.id,areaId)).for("share");
    const lockedMeetings=new Map<number,typeof meetings.$inferSelect>();
    for(const id of ids){const [row]=await tx.select().from(meetings).where(eq(meetings.id,id)).for("update");if(row)lockedMeetings.set(id,row);}
    const [actor]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
    const [liveBoard]=await tx.select().from(boards).where(and(activeRows.boards,eq(boards.id,source.board.id))).for("share");
    if(!actor?.isActive||actor.isSystem||actor.sessionVersion!==user.sessionVersion||!liveBoard||!liveBoard.isApplicationBoard||liveBoard.inventoryBoardId!=null||!await canAccessBoard(actor,liveBoard,"write",tx))throw new Error("Kein Schreibzugriff.");
    const liveVisible=await getVisibleFieldKeys(liveBoard.id,tx);
    if(!liveVisible.has("meeting"))throw new Error("Kein Schreibzugriff auf das Sitzungsfeld.");
    const liveMotionVisible=new Set(liveVisible);
    liveMotionVisible.add("planned_budget");
    const [card]=await tx.select().from(cards).where(and(activeRows.cards,eq(cards.id,cardId))).for("update");
    if(!card||card.boardId!==liveBoard.id)throw new Error("Antrag nicht mehr verfügbar.");
    const [current]=await tx.select().from(cardMeetingLinks).where(eq(cardMeetingLinks.cardId,cardId)).for("update");
    if((current?.revision??-1)!==revision)throw new Error("Die Sitzungsverknüpfung wurde geändert. Bitte neu laden.");
    if(target){
      const live=await requireMeeting(actor,target.id,"read",tx),manage=canManageMeeting(actor,live);
      const [existing]=await tx.select().from(meetingTopics).where(and(activeRows.meetingTopics,eq(meetingTopics.meetingId,live.id),eq(meetingTopics.financeCardId,cardId),eq(meetingTopics.transferred,false)));
      const [existingParent]=existing?.parentId==null?[]:await tx.select().from(meetingTopics).where(eq(meetingTopics.id,existing.parentId));
      // A confidential finance TOP (own or inherited) is treated like a missing one for non-managers: never changed, never revealed.
      const hidden=!manage&&!!existing&&(existing.confidential||!!existingParent?.confidential);
      if(live.state==="closed"&&(!existing||hidden))throw new Error("Diese Sitzung ist abgeschlossen. Für eine neue Einplanung muss ihre Verwaltung sie zuerst wieder öffnen.");
      if(live.state!=="closed"){
        const [area]=await tx.select().from(meetingAreas).where(eq(meetingAreas.id,live.areaId));
        // The read-access shortcut only covers areas without a finance board or bound to this board.
        // Another board's committee agenda changes only with write access to the meeting.
        // A hidden TOP counts like a missing one, so the outcome does not reveal it.
        const changesAgenda=!existing||existing.state==="withdrawn"||hidden;
        if(changesAgenda&&area.financeBoardId!=null&&area.financeBoardId!==liveBoard.id&&await meetingAccessLevel(actor,live,tx)!=="write")throw new Error("Dieser Sitzungsbereich ist mit einem anderen Antragsboard verknüpft. Die Einplanung erfordert Schreibzugriff auf die Sitzung.");
        let [root]=await tx.select().from(meetingTopics).where(and(activeRows.meetingTopics,eq(meetingTopics.meetingId,live.id),eq(meetingTopics.isFinanceTopic,true),eq(meetingTopics.transferred,false)));
        // Dieselbe Meldung wie bei fehlendem Zugriff: kein Hinweis auf vertrauliche TOPs.
        if(hidden||root?.confidential&&!manage)throw new Error("Kein Zugriff.");
        await touchMeeting(tx,live.id);
        const [max]=await tx.select({n:sql<number>`coalesce(max(${meetingTopics.position}),-1)+1`}).from(meetingTopics).where(and(activeRows.meetingTopics,eq(meetingTopics.meetingId,live.id)));
        if(!root)[root]=await tx.insert(meetingTopics).values({meetingId:live.id,title:"Finanzanträge",isFinanceTopic:true,kind:"decision",state:"scheduled",createdBy:actor.id,position:max.n}).returning();
        if(!["scheduled","treated"].includes(root.state))throw new Error("Der Finanzanträge-Haupt-TOP muss zunächst wieder eingeplant werden.");
        // Vorlage des Bereichs nur übernehmen, wenn der Bereich explizit an dieses Antragsboard gebunden
        // ist und alle enthaltenen Platzhalter auf dem Board aktuell sichtbar sind (kein Platzhalter-Bypass).
        const safeMotion = area.financeBoardId === liveBoard.id && validFinanceMotion(area.financeMotionTemplate, liveMotionVisible)
          ? area.financeMotionTemplate
          : "";
        if(!existing){const [topic]=await tx.insert(meetingTopics).values({meetingId:live.id,parentId:root.id,section:root.section,confidential:root.confidential,title:"Finanzantrag",isFinanceItem:true,financeCardId:cardId,motion:safeMotion,kind:"decision",state:"scheduled",createdBy:actor.id,position:max.n+1}).returning();await tx.insert(meetingTopicCards).values({topicId:topic.id,cardId});}
        else if(existing.state==="withdrawn")await tx.update(meetingTopics).set({state:"scheduled",parentId:root.id}).where(eq(meetingTopics.id,existing.id));
        // Configured status transitions retain the normal source restrictions and card lock rules.
        if(!card.lockedAt&&area.financeBoardId===liveBoard.id&&area.financeTargetStatusId&&(!area.financeSourceStatusIds.length||area.financeSourceStatusIds.includes(card.statusId)))move=await scheduleFinancialCard(tx,actor,cardId,live,root.id);
      }
      if(!card.lockedAt)await tx.update(cards).set({meeting:live.startsAt?berlinInputDate(live.startsAt).slice(0,10):null,updatedAt:new Date()}).where(eq(cards.id,cardId));
    }else if(!card.lockedAt)await tx.update(cards).set({meeting:null,updatedAt:new Date()}).where(eq(cards.id,cardId));
    if(oldMeetingId&&oldMeetingId!==target?.id){
      // Aus der gesperrten Zeile (FOR UPDATE) lesen, nicht aus dem Vorab-Snapshot.
      const old=lockedMeetings.get(oldMeetingId);
      if(old&&!old.deletedAt){
        // Zugriff vor jeder Prüfung von Status oder offenen/vertraulichen TOPs verlangen, damit
        // fehlender Zugriff weder Sitzungszustand noch Existenz vertraulicher TOPs verrät.
        const oldLive=await requireMeeting(actor,oldMeetingId,"read",tx).catch(()=>null);
        if(!oldLive)throw new Error("Die bisher verknüpfte Sitzung ist für dich nicht zugänglich. Bitte deren Verwaltung, den Antrag dort zu entfernen.");
        const open=and(activeRows.meetingTopics,eq(meetingTopics.meetingId,oldMeetingId),eq(meetingTopics.financeCardId,cardId),eq(meetingTopics.transferred,false),notInArray(meetingTopics.state,["treated","withdrawn"]));
        const pending=old.state!=="closed"?await tx.select().from(meetingTopics).where(open):[];
        if(pending.length){
          // Confidential TOPs (own or inherited) stay untouched and unrevealed for non-managers; their managers handle them.
          const parentIds=[...new Set(pending.flatMap(t=>t.parentId==null?[]:[t.parentId]))];
          const parents=parentIds.length?await tx.select().from(meetingTopics).where(inArray(meetingTopics.id,parentIds)):[];
          const manageOld=canManageMeeting(actor,oldLive);
          const visible=manageOld?pending:pending.filter(t=>!t.confidential&&!parents.some(p=>p.id===t.parentId&&p.confidential));
          if(visible.length){
            // Like scheduling: another board's committee agenda only changes with write access to that meeting.
            const [oldArea]=await tx.select().from(meetingAreas).where(eq(meetingAreas.id,oldLive.areaId));
            if(oldArea?.financeBoardId!=null&&oldArea.financeBoardId!==liveBoard.id&&await meetingAccessLevel(actor,oldLive,tx)!=="write")throw new Error("Die bisher verknüpfte Sitzung gehört zu einem Sitzungsbereich eines anderen Antragsboards. Das Entfernen erfordert Schreibzugriff auf die Sitzung.");
            await tx.update(meetingTopics).set({state:"withdrawn"}).where(and(open,inArray(meetingTopics.id,visible.map(t=>t.id))));await touchMeeting(tx,oldMeetingId);
          }
        }
      }
    }
    // scheduleFinancialCard may already have set the same link inside this transaction.
    const [latest]=await tx.select().from(cardMeetingLinks).where(eq(cardMeetingLinks.cardId,cardId));
    await tx.insert(cardMeetingLinks).values({cardId,meetingId,revision:(latest?.revision??-1)+1,updatedBy:user.id}).onConflictDoUpdate({target:cardMeetingLinks.cardId,set:{meetingId,revision:(latest?.revision??-1)+1,updatedBy:user.id}});
    await tx.insert(cardActivity).values({cardId,userId:user.id,type:"meeting",detail:target?`Sitzung verknüpft: ${target.title}`:"Sitzungsverknüpfung entfernt"});
  });
  await finishFinancialMove(move);await syncCardCashbookDocuments(cardId);
}
