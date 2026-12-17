// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { moveToTrash } from "@/lib/trash";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boards, cards, groups, meetingAreas, meetingAreaAccess, meetingBoards, meetingDocuments, meetings, meetingTopicCards, meetingTopicActivity, meetingTopics, users, type User } from "@/lib/db/schema";
import { canAccessBoard, canManageBoard, getBoardById } from "@/lib/authz";
import { getInventoryBoardById, canManageInventoryBoard } from "@/lib/inventory";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";
import { absPath, deleteStoredFile, saveNamedBuffer, saveNamedFile, validateUploadContent } from "@/lib/attachments";
import { areaAccessLevel, canConfigureAreaSettings, canManageArea, lockAreaSettings, canManageMeeting, meetingAccessLevel, MeetingError, requireArea, requireMeeting, requireTopic, visibleTopics } from "./access";
import { validFinanceMotionEdit } from "./finance-motion";
import {scheduleFinancialCard,finishFinancialMove,type FinancialMove} from "./finance-status";
import { defaultTopicsInput, type DefaultTopic } from "./presets";
import { agendaTopics } from "./agenda";
import { agendaSettingsInput, meetingInput, parseBerlinDate, topicInput, topicStates } from "./validation";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;
export type LiveMeetingActor = { user: User; mode: "read" | "write" | "settings" | "manage" };
/** Optimistische Versionsnummer aus Client-/Server-Action-Eingaben verbindlich prüfen (null/undefined umgeht sonst den Konfliktschutz). */
export function requireMeetingRevision(revision: unknown): number {
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 || revision > 2147483647) {
    throw new MeetingError("Die Sitzung wurde zwischenzeitlich geändert. Bitte neu laden.");
  }
  return revision;
}
export async function touchMeeting(tx: Tx, id: number, revision?: number, openOnly = true, actor?: LiveMeetingActor): Promise<{ live?: User; area?: typeof meetingAreas.$inferSelect; meeting: typeof meetings.$inferSelect }> {
  // Area settings lock the area before updating its meetings. Use the same order
  // here, including financial planning, which also reads the area under a lock.
  const [meeting] = await tx.select({ areaId: meetings.areaId }).from(meetings).where(trashAnd(activeRows.meetings, eq(meetings.id, id)));
  const [area] = meeting ? await tx.select().from(meetingAreas).where(eq(meetingAreas.id, meeting.areaId)).for("share") : [];
  let live: User | undefined;
  if (actor) {
    // Live identity and rights after the area lock (grants change under the area's update lock):
    // a revoked grant or deactivation must not win a change that was checked before.
    const [current] = await tx.select().from(users).where(eq(users.id, actor.user.id)).for("share");
    const level = current && !current.isSystem && area ? await areaAccessLevel(current, area, tx) : null;
    if (
      !current?.isActive ||
      current.isSystem ||
      current.sessionVersion !== actor.user.sessionVersion ||
      !area ||
      !level ||
      (actor.mode === "write" && level !== "write") ||
      (actor.mode === "settings" && !(await canConfigureAreaSettings(current, area, tx))) ||
      (actor.mode === "manage" && !canManageArea(current, area))
    ) throw new MeetingError("Kein Zugriff.");
    live = current;
  }
  const rows = await tx.update(meetings).set({ revision: sql`${meetings.revision} + 1` }).where(and(eq(meetings.id, id), revision == null ? undefined : eq(meetings.revision, revision), openOnly ? ne(meetings.state, "closed") : undefined)).returning();
  if (!rows.length) throw new MeetingError("Die Sitzung wurde zwischenzeitlich geändert. Bitte neu laden.");
  return { live, area, meeting: rows[0] };
}
/** Serialize document/link changes with closure, transfer, TOP edits and deletion. */
async function editTopic<T>(user: User, id: number, change: (tx: Tx, topic: typeof meetingTopics.$inferSelect, live: User) => Promise<T>): Promise<T> {
  const { topic, meeting } = await requireTopic(user, id, true);
  return db.transaction(async tx => {
    let live: User;
    if (meeting) {
      live = (await touchMeeting(tx, meeting.id, undefined, true, { user, mode: "write" })).live!;
    } else {
      const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
      if (!current?.isActive || current.isSystem || current.sessionVersion !== user.sessionVersion) throw new MeetingError("Kein Zugriff.");
      live = current;
    }
    const [current] = await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id, id))).for("update");
    if (!current || current.meetingId !== topic.meetingId) throw new MeetingError("Der TOP wurde zwischenzeitlich geändert. Bitte neu laden.");
    await requireTopic(live, id, true, tx);
    return change(tx, current, live);
  });
}
export async function manageSourceBoard(user: User, board: typeof boards.$inferSelect) {
  if (board.inventoryBoardId == null) return (await canManageBoard(user, board));
  const inventory = await getInventoryBoardById(board.inventoryBoardId);
  return !!inventory && inventory.loanBoardId === board.id && (await canManageInventoryBoard(user, inventory));
}
async function insertMeetingDefaults(tx:Tx,meetingId:number,userId:number,defaults:DefaultTopic[],position:number,includeMiscellaneous=false){
  let miscellaneousCreated:boolean=false;
  for(const {children,...root} of defaults){
    const isMiscellaneous:boolean=includeMiscellaneous&&!miscellaneousCreated&&!root.confidential&&root.section==="public"&&root.title.trim().toLocaleLowerCase("de")==="sonstiges";
    miscellaneousCreated ||= isMiscellaneous;
    // The automatic "Sonstiges" TOP is visible to every participant; Unter-TOPs keep the parent's confidentiality.
    const confidential=root.confidential&&!isMiscellaneous;
    const [topic]=await tx.insert(meetingTopics).values({...root,confidential,isMiscellaneous,meetingId,createdBy:userId,state:"scheduled",position:position++}).returning({id:meetingTopics.id});
    for(const child of children)await tx.insert(meetingTopics).values({...child,confidential:child.confidential||confidential,section:root.section,parentId:topic.id,meetingId,createdBy:userId,state:"scheduled",position:position++});
  }
  if(includeMiscellaneous&&!miscellaneousCreated)await tx.insert(meetingTopics).values({meetingId,createdBy:userId,title:"Sonstiges",section:"public",state:"scheduled",durationMinutes:5,isMiscellaneous:true,position});
}
export async function applyAreaDefaultsToMeeting(user:User,id:number,revision:number){
  const validRevision=requireMeetingRevision(revision);
  const meeting=await requireMeeting(user,id,"write");
  await db.transaction(async tx=>{
    const [area]=await tx.select().from(meetingAreas).where(eq(meetingAreas.id,meeting.areaId)).for("update");
    const [live]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
    if(!live?.isActive||live.isSystem||live.sessionVersion!==user.sessionVersion)throw new MeetingError("Kein Zugriff.");
    await requireMeeting(live,id,"write",tx);await touchMeeting(tx,id,validRevision);
    const [current]=await tx.select().from(meetings).where(trashAnd(activeRows.meetings, eq(meetings.id,id)));
    if(current.defaultsApplied)throw new MeetingError("Die Standard-TOPs wurden für diese Sitzung bereits übernommen.");
    const defaults=defaultTopicsInput.parse(area?.defaultTopics??[]);if(!defaults.length&&!area?.includeMiscellaneous)throw new MeetingError("Für diesen Bereich sind keine Standard-TOPs hinterlegt.");
    const [max]=await tx.select({n:sql<number>`coalesce(max(${meetingTopics.position}),-1)+1`}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,id)));
    await insertMeetingDefaults(tx,id,user.id,defaults,max.n,area?.includeMiscellaneous??false);
    await tx.update(meetings).set({defaultsApplied:true}).where(eq(meetings.id,id));
  });
}
export async function saveMeeting(user: User, id: number | null, raw: unknown, revision?: number) {
  const parsed = meetingInput.safeParse(raw);
  if (!parsed.success) throw new MeetingError("Bitte Titel und gültige Sitzungsangaben ergänzen.");
  let startsAt: Date | null, submissionDeadline: Date | null;
  try { startsAt = parseBerlinDate(parsed.data.startsAt); submissionDeadline = parseBerlinDate(parsed.data.submissionDeadline); }
  catch { throw new MeetingError("Bitte gültige Termine in Europe/Berlin angeben."); }
  if (startsAt && submissionDeadline && submissionDeadline > startsAt) throw new MeetingError("Die Einreichungsfrist muss vor dem Sitzungsbeginn liegen.");
  const area = await requireArea(user, parsed.data.areaId, "write");
  const values = { ...parsed.data, committee: area.name, ownerId: area.ownerId, startsAt, submissionDeadline };
  if (id == null) {
    if (!user.isActive) throw new MeetingError("Kein Zugriff.");
    return db.transaction(async tx=>{
      const [currentArea]=await tx.select().from(meetingAreas).where(eq(meetingAreas.id,area.id)).for("update");
      if(!currentArea)throw new MeetingError("Der Sitzungsbereich existiert nicht mehr.");
      const [live]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
      if(!live?.isActive||live.isSystem)throw new MeetingError("Kein Zugriff.");
      await requireArea(live,area.id,"write",tx);
      const defaults=defaultTopicsInput.parse(currentArea.defaultTopics);
      const [meeting]=await tx.insert(meetings).values({...values,defaultsApplied:defaults.length>0||currentArea.includeMiscellaneous}).returning();
      await insertMeetingDefaults(tx,meeting.id,user.id,defaults,0,currentArea.includeMiscellaneous);
      return meeting.id;
    });
  }
  const validRevision = requireMeetingRevision(revision);
  const previous = await requireMeeting(user, id, "write");
  if (previous.areaId !== area.id) throw new MeetingError("Die Bereichszuordnung kann nicht über Sitzungseinstellungen geändert werden.");
  await db.transaction(async tx => {
    const [currentArea] = await tx.select().from(meetingAreas).where(eq(meetingAreas.id, area.id)).for("share");
    const [current] = await tx.select().from(meetings).where(trashAnd(activeRows.meetings, eq(meetings.id, id))).for("update");
    // Live identity and rights after the locks: a revoked grant or deactivation must not win a queued save.
    const [actor] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
    if (!currentArea || !current || !actor?.isActive || actor.isSystem || await areaAccessLevel(actor, currentArea, tx) !== "write") throw new MeetingError("Kein Zugriff.");
    // A closed meeting is a historical record: only the meeting management may change or reopen it.
    if (current.state === "closed" && !await canConfigureAreaSettings(actor, currentArea, tx)) {
      throw new MeetingError("Eine abgeschlossene Sitzung kann nur die Sitzungsverwaltung ändern oder wieder öffnen.");
    }
    await touchMeeting(tx, id, validRevision, false);
    await tx.update(meetings).set(values).where(eq(meetings.id, id));
  });
  return id;
}
export async function saveAreaGrant(user: User, areaId: number, subject: "user" | "group", subjectId: number, level: "read" | "write" | "remove") {
  await requireArea(user, areaId, "settings");
  if (!["user", "group"].includes(subject) || !["read", "write", "remove"].includes(level) || !Number.isSafeInteger(subjectId) || subjectId < 1) throw new MeetingError("Ungültige Freigabe.");
  const table = subject === "user" ? users : groups;
  // Neue oder geänderte Freigaben nur an aktive Konten; Entfernen bleibt immer möglich.
  const [target] = await db.select({ id: table.id }).from(table).where(and(eq(table.id, subjectId),subject==="group"?sql`${groups.deletedAt} is null`:level==="remove"?eq(users.isSystem,false):and(eq(users.isSystem,false),eq(users.isActive,true))));
  if (!target) throw new MeetingError("Person oder Gruppe nicht vorhanden.");
  const field = subject === "user" ? meetingAreaAccess.userId : meetingAreaAccess.groupId;
  await db.transaction(async tx => {
  await lockAreaSettings(tx,user,areaId);
  if (level === "remove") { await tx.delete(meetingAreaAccess).where(and(eq(meetingAreaAccess.areaId, areaId), eq(field, subjectId))); return; }
  await tx.insert(meetingAreaAccess).values({ areaId, userId: subject === "user" ? subjectId : null, groupId: subject === "group" ? subjectId : null, accessLevel: level }).onConflictDoUpdate({ target: [meetingAreaAccess.areaId, field], set: { accessLevel: level } });
  });
}
export async function bindMeetingBoard(user: User, meetingId: number, boardId: number, remove = false) {
  const meeting=await requireMeeting(user, meetingId, "settings");
  const board = await getBoardById(boardId);
  if (!board || !(await manageSourceBoard(user, board))) throw new MeetingError("Die Anbindung erfordert Verwaltungsrechte für Sitzung und Board.");
  await db.transaction(async tx=>{
  await lockAreaSettings(tx,user,meeting.areaId);
  const [live]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
  if(!live?.isActive||live.isSystem)throw new MeetingError("Kein Zugriff.");
  await requireMeeting(live,meetingId,"settings",tx);
  if (remove) await tx.delete(meetingBoards).where(and(eq(meetingBoards.meetingId, meetingId), eq(meetingBoards.boardId, boardId)));
  else await tx.insert(meetingBoards).values({ meetingId, boardId }).onConflictDoNothing();
  });
}
async function validateParent(user: User, meetingId: number | null, parentId: number | null, topicId?: number, previousParent?: number | null) {
  if(parentId==null)return null;
  if(meetingId==null||parentId===topicId)throw new MeetingError("Ein Unter-TOP braucht einen anderen Haupt-TOP derselben Sitzung.");
  const {topic:parent}=await requireTopic(user,parentId);
  if(parent.transferred)throw new MeetingError("Der Haupt-TOP wurde bereits weitergegeben.");
  if(parent.meetingId!==meetingId||parent.parentId!=null)throw new MeetingError("Unter-TOPs können nur einem Haupt-TOP derselben Sitzung zugeordnet werden.");
  if(parentId!==previousParent&&!["scheduled","treated"].includes(parent.state))throw new MeetingError("Bitte zuerst den Haupt-TOP einplanen.");
  if(topicId!=null){
    const children=await db.select({id:meetingTopics.id,confidential:meetingTopics.confidential}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.parentId,topicId)));
    if(children.length){
      // Nur vertrauliche Unter-TOPs: Für Personen ohne Verwaltungsrecht wie fehlender Zugriff (kein Existenzorakel).
      const hiddenOnly=meetingId!=null&&children.every(child=>child.confidential)&&!canManageMeeting(user,await requireMeeting(user,meetingId));
      throw new MeetingError(hiddenOnly?"Kein Zugriff.":"Ein Haupt-TOP mit Unter-TOPs kann nicht selbst untergeordnet werden.");
    }
  }
  return parent;
}
export async function createTopic(user: User, meetingId: number | null, raw: unknown, cardId?: number) {
  const parsed = topicInput.safeParse(raw);
  if (!parsed.success) throw new MeetingError("Bitte Titel, Art und Dauer (1–480 Minuten) prüfen.");
  let values = parsed.data;
  if (!user.isActive) throw new MeetingError("Kein Zugriff.");
  let liveMode: "read" | "write" = "read";
  if (meetingId != null) {
    const meeting = await requireMeeting(user, meetingId);
    if (meeting.state === "closed") throw new MeetingError("Die Sitzung ist abgeschlossen.");
    const level = await meetingAccessLevel(user, meeting);
    if (!level) throw new MeetingError("Kein Zugriff.");
    const writer = level === "write";
    liveMode = level;
    if (!writer) {
      if (values.parentId!=null) throw new MeetingError("Vorschläge können nur als eigenständige TOPs eingereicht werden.");
      if (values.confidential) throw new MeetingError("Vertrauliche TOPs darf nur die Sitzungsverwaltung anlegen.");
      if (meeting.submissionDeadline && meeting.submissionDeadline < new Date()) throw new MeetingError("Die Einreichungsfrist ist abgelaufen.");
      values = { ...values, state: "proposed", section: "public", confidential: false, outcome: "" };
    } else if (values.confidential && !canManageMeeting(user, meeting)) throw new MeetingError("Vertrauliche TOPs verwaltet nur die Sitzungsverwaltung.");
    if (cardId != null && !writer) throw new MeetingError("Kartenverknüpfungen erfordern Schreibzugriff auf die Tagesordnung.");
  }
  if(meetingId==null)values={...values,section:"public"};
  const parent=await validateParent(user,meetingId,values.parentId);
  if(parent?.confidential)values={...values,confidential:true};
  if(values.parentId!=null&&values.state==="proposed")values={...values,state:"scheduled"};
  if (cardId != null) await readableCard(user, cardId);
  const [topic] = await db.transaction(async tx => {
    let live: User;
    if (meetingId != null) {
      const touched = await touchMeeting(tx, meetingId, undefined, true, { user, mode: values.confidential ? "manage" : liveMode });
      live = touched.live!;
      if (values.parentId != null) {
        const [liveParent] = await tx.select({ confidential: meetingTopics.confidential, meetingId: meetingTopics.meetingId }).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id, values.parentId)));
        if (!liveParent || liveParent.meetingId !== meetingId) throw new MeetingError("Der Haupt-TOP wurde geändert. Bitte neu laden.");
        if (liveParent.confidential) {
          if (!canManageArea(live, touched.area!)) throw new MeetingError("Vertrauliche TOPs verwaltet nur die Sitzungsverwaltung.");
          values = { ...values, confidential: true };
        }
      }
    } else {
      const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
      if (!current?.isActive || current.isSystem || current.sessionVersion !== user.sessionVersion) throw new MeetingError("Kein Zugriff.");
      live = current;
    }
    if (cardId != null) await readableCard(live, cardId, false, tx);
    const [max] = await tx.select({ n: sql<number>`coalesce(max(${meetingTopics.position}), -1) + 1` }).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, meetingId == null ? eq(meetingTopics.createdBy, user.id) : eq(meetingTopics.meetingId, meetingId)));
    const result = await tx.insert(meetingTopics).values({ ...values, meetingId, createdBy: user.id, position: max.n }).returning();
    if (cardId != null) await tx.insert(meetingTopicCards).values({ topicId: result[0].id, cardId });
    return result;
  });
  return topic.id;
}
export async function saveTopic(user: User, id: number, raw: unknown, revision: number, disclose: boolean) {
  const { topic, meeting } = await requireTopic(user, id, true);
  const parsed = topicInput.safeParse(raw);
  if (!parsed.success) throw new MeetingError("Bitte Titel, Art und Dauer prüfen.");
  if(topic.isMiscellaneous&&(parsed.data.parentId!=null||parsed.data.section!=="public"||parsed.data.confidential))throw new MeetingError("Sonstiges bleibt ein eigenständiger letzter TOP im öffentlichen Teil.");
  if(topic.isFinanceTopic&&parsed.data.parentId!=null)throw new MeetingError("Der Finanzanträge-TOP muss ein Haupt-TOP bleiben.");
  if(topic.isFinanceItem&&parsed.data.parentId!==topic.parentId)throw new MeetingError("Eingeplante Finanzanträge bleiben ihrem Finanzanträge-TOP zugeordnet. Zum Neuplanen bitte den Unter-TOP entfernen und erneut einplanen.");
  if (meeting && parsed.data.confidential && !canManageMeeting(user, meeting)) throw new MeetingError("Vertrauliche TOPs verwaltet nur die Sitzungsverwaltung.");
  const parent=await validateParent(user,topic.meetingId,parsed.data.parentId,id,topic.parentId);
  const oldParent=topic.parentId==null?null:(await requireTopic(user,topic.parentId)).topic;
  if((topic.confidential||oldParent?.confidential)&&!parsed.data.confidential&&!parent?.confidential&&!disclose)throw new MeetingError("Bitte die Freigabe der Inhalte und Unterlagen bestätigen.");
  if(parent?.confidential)parsed.data.confidential=true;
  if(parsed.data.parentId!=null&&parsed.data.state==="proposed")parsed.data.state="scheduled";
  // Personal topics carry no agenda section: only the target meeting's writers place them (see transferTopic).
  if(!meeting)parsed.data.section="public";
  let move:FinancialMove|undefined;
  const validRevision = meeting ? requireMeetingRevision(revision) : undefined;
  await db.transaction(async tx => {
    let live: User;
    let liveArea: typeof meetingAreas.$inferSelect | undefined;
    let liveMeeting: typeof meetings.$inferSelect | undefined;
    if (meeting) {
      const touched = await touchMeeting(tx, meeting.id, validRevision, true, { user, mode: "write" });
      live = touched.live!;
      liveArea = touched.area!;
      liveMeeting = touched.meeting;
    } else {
      const [current] = await tx.select().from(users).where(eq(users.id, user.id)).for("share");
      if (!current?.isActive || current.isSystem || current.sessionVersion !== user.sessionVersion) throw new MeetingError("Kein Zugriff.");
      live = current;
    }
    const [fresh] = await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id, id))).for("update");
    if (!fresh || fresh.meetingId !== topic.meetingId || fresh.transferred) throw new MeetingError("Der TOP wurde zwischenzeitlich geändert. Bitte neu laden.");
    if (!meeting && live.role !== "admin" && fresh.createdBy !== live.id) throw new MeetingError("Kein Zugriff.");
    if (fresh.isMiscellaneous && (parsed.data.parentId != null || parsed.data.section !== "public" || parsed.data.confidential)) {
      throw new MeetingError("Sonstiges bleibt ein eigenständiger letzter TOP im öffentlichen Teil.");
    }
    const nextData = { ...parsed.data };
    if (fresh.isFinanceItem && nextData.motion !== fresh.motion) {
      let visible: Set<string> | null = null;
      if (fresh.financeCardId != null) {
        const [ref] = await tx.select({ board: boards })
          .from(cards)
          .innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId)))
          .where(trashAnd(activeRows.cards, eq(cards.id, fresh.financeCardId)));
        if (ref && await canAccessBoard(live, ref.board, "read", tx)) {
          visible = await getVisibleFieldKeys(ref.board.id, tx);
          if (ref.board.isApplicationBoard) visible.add("planned_budget");
        }
      }
      if (!validFinanceMotionEdit(nextData.motion, fresh.motion, visible)) {
        throw new MeetingError("Bitte höchstens 10.000 Zeichen und nur bereits enthaltene oder für dich freigegebene Kartenfeld-Platzhalter verwenden.");
      }
    }
    if (meeting) {
      const [liveOldParent] = fresh.parentId == null ? [] : await tx.select({ confidential: meetingTopics.confidential }).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id, fresh.parentId)));
      const [liveNewParent] = nextData.parentId == null ? [] : await tx.select({ confidential: meetingTopics.confidential, meetingId: meetingTopics.meetingId }).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id, nextData.parentId)));
      if (nextData.parentId != null && (!liveNewParent || liveNewParent.meetingId !== meeting.id)) throw new MeetingError("Der Haupt-TOP wurde geändert. Bitte neu laden.");
      const wasConfidential = fresh.confidential || !!liveOldParent?.confidential;
      if (liveNewParent?.confidential) nextData.confidential = true;
      const isConfidential = nextData.confidential;
      if ((wasConfidential || isConfidential) && !canManageArea(live, liveArea!)) {
        throw new MeetingError("Vertrauliche TOPs verwaltet nur die Sitzungsverwaltung.");
      }
      if (wasConfidential && !isConfidential && !disclose) {
        throw new MeetingError("Bitte die Freigabe der Inhalte und Unterlagen bestätigen.");
      }
      if (fresh.isFinanceItem && nextData.state === "scheduled" && fresh.state !== "scheduled") {
        if (fresh.financeCardId == null) throw new MeetingError("Die Finanzantragskarte wurde gelöscht.");
        move = await scheduleFinancialCard(tx, live, fresh.financeCardId, liveMeeting!, fresh.parentId);
      }
    }
    await tx.update(meetingTopics).set(nextData).where(eq(meetingTopics.id, id));
    if (nextData.confidential) await tx.update(meetingTopics).set({ confidential: true }).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.parentId, id)));
    await syncPersonalCompletion(tx, fresh.originTopicId);
  });
  await finishFinancialMove(move);
}
/** Preserve content, parent, confidentiality and documents when accepting a proposal. */
export async function scheduleTopic(user:User,id:number,revision:number,section?:"opening"|"public"|"non_public") {
  const {topic,meeting}=await requireTopic(user,id,true);
  if(!meeting||!["proposed","deferred"].includes(topic.state))throw new MeetingError("Dieser TOP kann nicht direkt eingeplant werden. Bitte neu laden.");
  await saveTopic(user,id,{...topic,section:section??topic.section,state:"scheduled"},revision,false);
}
export async function transferTopic(user: User, id: number, targetMeetingId: number, disclose: boolean): Promise<number> {
  const {topic,meeting}=await requireTopic(user,id);
  if(topic.isMiscellaneous)throw new MeetingError("Der automatische Sonstiges-TOP wird für jede Sitzung separat angelegt und nicht weitergegeben.");
  if(meeting&&topic.state==="withdrawn")throw new MeetingError("Zurückgezogene TOPs werden nicht übernommen. Die einreichende Person kann das Thema aus ihrem Themenspeicher neu vorschlagen.");
  if(topic.resolvedAt)throw new MeetingError("Dieses Thema ist bereits erledigt.");
  if(topic.transferred)throw new MeetingError("Dieser TOP wurde bereits weitergegeben. Bitte den aktuellen TOP öffnen.");
  // Die Weitergabe markiert die Quelle (weitergegeben, ggf. ausgeblendet): Eine abgeschlossene Sitzung
  // ist ein historischer Datensatz und ändert sich nur durch die Sitzungsverwaltung (wie saveMeeting).
  const sourceMode=meeting?.state==="closed"?"settings" as const:"write" as const;
  if(meeting)await requireMeeting(user,meeting.id,sourceMode);
  const target=await requireMeeting(user,targetMeetingId,meeting?"write":"read");
  const targetWriter=await meetingAccessLevel(user,target)==="write";
  if(!disclose)throw new MeetingError("Bitte die Freigabe an den neuen Teilnehmerkreis bestätigen.");
  if(target.id===topic.meetingId||target.state==="closed")throw new MeetingError("Bitte eine andere, offene Sitzung auswählen.");
  if(!targetWriter&&target.submissionDeadline&&target.submissionDeadline<new Date())throw new MeetingError("Die Einreichungsfrist ist abgelaufen.");
  const inheritedPrivate=topic.parentId!=null&&(await requireTopic(user,topic.parentId)).topic.confidential;
  const childIds=meeting&&topic.parentId==null?(await visibleTopics(user,meeting.id)).filter(row=>row.parentId===id&&!row.transferred&&row.state!=="withdrawn").map(row=>row.id):[];
  const sources=[{...topic,confidential:topic.confidential||!!inheritedPrivate}];
  for(const childId of childIds)sources.push((await requireTopic(user,childId)).topic);
  if(sources.some(row=>row.confidential)&&!canManageMeeting(user,target))throw new MeetingError("Vertrauliche TOPs darf nur die Ziel-Sitzungsverwaltung übernehmen.");
  const prepared:{topic:typeof topic;files:Awaited<ReturnType<typeof saveNamedBuffer>>[];links:Awaited<ReturnType<typeof visibleTopicLinks>>}[]=[];
  try {
    for(const source of sources){
      const item={topic:source,files:[] as Awaited<ReturnType<typeof saveNamedBuffer>>[],links:targetWriter?await visibleTopicLinks(user,source.id):[]};prepared.push(item);
      const docs=await db.select().from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,source.id)));
      for(const doc of docs)item.files.push(await saveNamedBuffer("meeting-topics/copies",doc.filename,await readFile(absPath(doc.path)),doc.mime));
    }
    for(const source of sources)await requireTopic(user,source.id);
    if(meeting)await requireMeeting(user,meeting.id,sourceMode);
    const latestTarget=await requireMeeting(user,target.id,meeting?"write":"read");
    const liveTargetWriter=targetWriter&&await meetingAccessLevel(user,latestTarget)==="write";
    if(!meeting&&!liveTargetWriter&&latestTarget.submissionDeadline&&latestTarget.submissionDeadline<new Date())throw new MeetingError("Die Einreichungsfrist ist abgelaufen.");
    return await db.transaction(async tx=>{
      // Quelle: nur bei bereits geprüftem Verwaltungsrecht auch abgeschlossen; eine inzwischen geschlossene Quelle wird abgewiesen.
      const anyConfidential = sources.some(row => row.confidential);
      let live!: User;
      let sourceArea: typeof meetingAreas.$inferSelect | undefined;
      let targetArea!: typeof meetingAreas.$inferSelect;
      for(const mid of [meeting?.id,target.id].filter((v):v is number=>v!=null).sort((a,b)=>a-b)){
        const isTarget=mid===target.id;
        const mode=isTarget?(anyConfidential?"manage":meeting||liveTargetWriter?"write":"read"):sourceMode;
        const touched=await touchMeeting(tx,mid,isTarget?target.revision:meeting!.revision,isTarget||sourceMode!=="settings",{user,mode});
        live=touched.live!;
        if(isTarget)targetArea=touched.area!;else sourceArea=touched.area!;
      }
      const targetManage=canManageArea(live,targetArea);
      const liveTargetWrite=liveTargetWriter&&await areaAccessLevel(live,targetArea,tx)==="write";
      // Serialize repeated proposals even when they target different meetings.
      const origin=topic.originTopicId??(meeting==null?topic.id:null);
      let predecessor=topic.id;
      if(origin!=null){
        const [root]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,origin))).for("update");
        if(!root||!meeting&&(root.state==="treated"||root.resolvedAt!=null))throw new MeetingError("Dieses Thema wurde bereits behandelt.");
        if(!meeting){const [last]=await tx.select({id:meetingTopics.id}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.originTopicId,origin))).orderBy(sql`${meetingTopics.id} desc`).limit(1);predecessor=last?.id??topic.id;}
        const active=await tx.select({id:meetingTopics.id}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, and(eq(meetingTopics.originTopicId,origin),eq(meetingTopics.transferred,false),inArray(meetingTopics.state,["proposed","scheduled"]))));
        if(active.some(row=>row.id!==topic.id))throw new MeetingError("Das Thema ist bereits für eine Sitzung vorgeschlagen oder eingeplant. Bitte zuerst dort vertagen oder zurückziehen.");
      }
      const [fresh]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,id))).for("update");
      if(!fresh||fresh.transferred||fresh.meetingId!==topic.meetingId)throw new MeetingError("Das Thema wurde bereits weitergegeben. Bitte neu laden.");
      // Persönliche Themen (meetingId == null): nach langsamer Dateikopie unter Sperre erneut
      // prüfen, ob die live gelesene Person weiterhin Admin oder Ersteller ist.
      if(fresh.meetingId==null&&live.role!=="admin"&&fresh.createdBy!==live.id)throw new MeetingError("Kein Zugriff.");
      const sourceManage=fresh.meetingId==null?(live.role==="admin"||fresh.createdBy===live.id):canManageArea(live,sourceArea!);
      const [freshParent]=fresh.parentId==null?[]:await tx.select({confidential:meetingTopics.confidential}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,fresh.parentId)));
      const freshRootConfidential=fresh.confidential||!!freshParent?.confidential;
      if(freshRootConfidential&&!sourceManage)throw new MeetingError("Kein Zugriff.");
      if((freshRootConfidential||anyConfidential)&&!targetManage)throw new MeetingError("Vertrauliche TOPs darf nur die Ziel-Sitzungsverwaltung übernehmen.");
      const targetTopics=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,target.id)));
      const targetById=new Map(targetTopics.map(t=>[t.id,t]));
      const effectivelyConfidential=(t:typeof targetTopics[number])=>t.confidential||(t.parentId!=null&&!!targetById.get(t.parentId)?.confidential);
      // Konflikte mit vertraulichen TOPs (auch geerbt vom Haupt-TOP) melden Personen ohne Verwaltungsrecht wie fehlenden Zugriff.
      const conflict=(rows:typeof targetTopics,message:string)=>{if(rows.length)throw new MeetingError(!targetManage&&rows.every(effectivelyConfidential)?"Kein Zugriff.":message);};
      if(topic.isFinanceTopic)conflict(targetTopics.filter(t=>t.isFinanceTopic&&!t.transferred),"Die Zielsitzung hat bereits einen Finanzanträge-TOP. Bitte die Anträge dort einzeln einplanen.");
      const financeParent=topic.isFinanceItem?targetTopics.find(t=>t.isFinanceTopic&&!t.transferred&&(targetManage||!effectivelyConfidential(t))):null;
      if(topic.isFinanceItem&&!financeParent)throw new MeetingError("Bitte in der Zielsitzung zuerst einen Finanzanträge-TOP festlegen.");
      if(financeParent)await requireTopic(live,financeParent.id,false,tx);
      conflict(targetTopics.filter(t=>!t.transferred&&t.financeCardId!=null&&sources.some(source=>source.financeCardId===t.financeCardId)),"Ein Finanzantrag ist in der Zielsitzung bereits vorhanden.");
      const [max]=await tx.select({n:sql<number>`coalesce(max(${meetingTopics.position}),-1)+1`}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId,target.id)));
      let newRoot=0;
      for(const [index,item] of prepared.entries()){
        const {id:_id,createdAt:_createdAt,...content}=item.topic;
        // Like finance planning: a TOP under a confidential parent keeps that confidentiality on its own.
        const inheritedConfidential=index===0?!!financeParent?.confidential||freshRootConfidential:!!prepared[0].topic.confidential||freshRootConfidential;
        const [created]=await tx.insert(meetingTopics).values({...content,confidential:content.confidential||inheritedConfidential,meetingId:target.id,parentId:index===0?financeParent?.id??null:newRoot,state:"proposed",section:liveTargetWrite?content.section:"public",outcome:liveTargetWrite?content.outcome:"",position:max.n+index,createdBy:item.topic.createdBy??user.id,originTopicId:item.topic.originTopicId??(meeting==null?item.topic.id:null),previousTopicId:index===0?predecessor:item.topic.id,transferred:false,hiddenAfterTransfer:false}).returning();
        if(index===0)newRoot=created.id;
        for(const file of item.files)await tx.insert(meetingDocuments).values({topicId:created.id,filename:file.filename,path:file.relPath,mime:file.mime,size:file.size,uploadedBy:user.id});
        // Card references on a meeting TOP require write access to its agenda AND live read access
        // to each referenced card under transaction locks (revoked board access during copy is dropped).
        if(liveTargetWrite){
          for(const link of item.links){
            const allowed=await readableCard(live,link.id,false,tx).then(()=>true,()=>false);
            if(allowed)await tx.insert(meetingTopicCards).values({topicId:created.id,cardId:link.id});
          }
        }
        if(meeting)await tx.update(meetingTopics).set({transferred:true,hiddenAfterTransfer:item.topic.state==="scheduled"}).where(eq(meetingTopics.id,item.topic.id));
      }
      return newRoot;
    });
  }catch(error){for(const item of prepared)for(const file of item.files)await deleteStoredFile(file.relPath);throw error;}
}
/** Keep a private master until one of its submitted occurrences is treated. */
async function syncPersonalCompletion(tx:Tx,origin:number|null){
  if(origin==null)return;
  const [root]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,origin))).for("update");if(!root||root.meetingId!=null)return;
  const active=await tx.select({id:meetingTopics.id}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, and(eq(meetingTopics.originTopicId,origin),eq(meetingTopics.transferred,false),inArray(meetingTopics.state,["proposed","scheduled"]))));
  if(active.length>1)throw new MeetingError("Das Thema ist bereits für eine andere Sitzung vorgeschlagen oder eingeplant.");
  const [treated]=await tx.select({id:meetingTopics.id}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, and(eq(meetingTopics.originTopicId,origin),eq(meetingTopics.state,"treated")))).limit(1);
  await tx.update(meetingTopics).set({state:treated?"treated":"proposed",...(active.length?{resolvedAt:null}:{})}).where(eq(meetingTopics.id,origin));
}
export async function setTopicStatus(user:User,id:number,state:string,revision:number,section?:"opening"|"public"|"non_public"){
  const validRevision=requireMeetingRevision(revision);
  if(!Object.prototype.hasOwnProperty.call(topicStates,state))throw new MeetingError("Ungültiger TOP-Status.");
  const {topic,meeting}=await requireTopic(user,id,true);
  if(!meeting)throw new MeetingError("Dieses Thema ist noch keiner Sitzung zugeordnet.");
  if(topic.isMiscellaneous&&section!==undefined&&section!=="public")throw new MeetingError("Sonstiges bleibt im öffentlichen Teil.");
  if(section!==undefined&&!["opening","public","non_public"].includes(section))throw new MeetingError("Ungültiger Tagesordnungsbereich.");
  let move:FinancialMove|undefined;
  await db.transaction(async tx=>{
    const {live,area,meeting:liveMeeting}=await touchMeeting(tx,meeting.id,validRevision,true,{user,mode:"write"});
    const [fresh]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,id))).for("update");
    if(!fresh||fresh.meetingId!==meeting.id||fresh.transferred)throw new MeetingError("Der TOP wurde zwischenzeitlich geändert. Bitte neu laden.");
    const [freshParent]=fresh.parentId==null?[]:await tx.select({confidential:meetingTopics.confidential}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,fresh.parentId)));
    if((fresh.confidential||freshParent?.confidential)&&!canManageArea(live!,area!))throw new MeetingError("Kein Zugriff.");
    if(fresh.isFinanceItem&&state==="scheduled"&&fresh.state!=="scheduled"){if(fresh.financeCardId==null)throw new MeetingError("Die Finanzantragskarte wurde gelöscht.");move=await scheduleFinancialCard(tx,live!,fresh.financeCardId,liveMeeting,fresh.parentId);}
    await tx.update(meetingTopics).set({state:state as typeof topic.state,...(section!==undefined?{section}:{})}).where(eq(meetingTopics.id,id));
    await syncPersonalCompletion(tx,fresh.originTopicId);
  });
  await finishFinancialMove(move);
}
export async function reorderTopics(user: User, meetingId: number, ids: number[], revision: number) {
  const validRevision = requireMeetingRevision(revision);
  const meeting = await requireMeeting(user, meetingId, "write");
  if (meeting.state === "closed") throw new MeetingError("Die Sitzung ist abgeschlossen.");
  if (ids.length > 1000 || ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) throw new MeetingError("Ungültige Reihenfolge.");
  await db.transaction(async tx => {
    const { live, area } = await touchMeeting(tx, meetingId, validRevision, true, { user, mode: "write" });
    const rows = await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.meetingId, meetingId))).orderBy(asc(meetingTopics.position), asc(meetingTopics.id));
    const allowed=rows.filter(row=>!row.confidential||canManageArea(live!,area!));
    const allowedIds=new Set(allowed.map(t=>t.id));
    const filtered=allowed.filter(row=>(row.parentId==null||allowedIds.has(row.parentId))&&!row.hiddenAfterTransfer);
    const shownIds=new Set(filtered.map(t=>t.id));
    const editable = agendaTopics(filtered.map(row=>row.parentId!=null&&!shownIds.has(row.parentId)?{...row,parentId:null}:row),meeting);
    if (editable.length !== ids.length || ids.some(id => !editable.some(row => row.id === id))) throw new MeetingError("Die Tagesordnung wurde geändert. Bitte neu laden.");
    const ordered=ids.map((id,index)=>({...editable.find(row=>row.id===id)!,position:index}));
    if(agendaTopics(ordered,meeting).map(row=>row.id).join(",")!==ids.join(","))throw new MeetingError("Haupt-TOPs werden zusammen mit ihren Unter-TOPs sortiert. Unter-TOPs bleiben in ihrer Gruppe.");
    const slots=editable.map(row=>row.position).sort((a,b)=>a-b);
    for (const [index, id] of ids.entries()) await tx.update(meetingTopics).set({ position: slots[index] }).where(eq(meetingTopics.id, id));
  });
}
export async function readableCard(user: User, cardId: number, write = false, reader: Reader = db) {
  if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647) throw new MeetingError("Karte nicht verfügbar.");
  const [card] = await reader.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
  const board = card && await getBoardById(card.boardId, reader);
  if (!card || !board || !(await canAccessBoard(user, board, write ? "write" : "read", reader))) throw new MeetingError("Karte nicht verfügbar.");
  return { card, board };
}
export async function linkTopicCard(user: User, topicId: number, cardId: number, remove = false) {
  await requireTopic(user, topicId, true);
  await readableCard(user, cardId);
  await editTopic(user, topicId, async (tx, _topic, live) => {
    await readableCard(live, cardId, false, tx);
    if (remove) await tx.delete(meetingTopicCards).where(and(eq(meetingTopicCards.topicId, topicId), eq(meetingTopicCards.cardId, cardId)));
    else await tx.insert(meetingTopicCards).values({ topicId, cardId }).onConflictDoNothing();
  });
}
/** Only this filtered projection may reach a page or client. No locked-card metadata. */
export async function visibleTopicLinks(user: User, topicId: number) {
  await requireTopic(user, topicId);
  const rows = await db.select({ card: cards, board: boards }).from(meetingTopicCards).innerJoin(cards, trashAnd(activeRows.cards, eq(cards.id, meetingTopicCards.cardId))).innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId))).where(eq(meetingTopicCards.topicId, topicId));
  const result: { id: number; title: string; boardName: string }[] = [];
  for (const row of rows) if (await canAccessBoard(user, row.board)) result.push({ id: row.card.id, title: row.card.title, boardName: row.board.name });
  return result;
}
export async function visibleMeetingBoards(user: User, meetingId: number) {
  await requireMeeting(user, meetingId);
  const rows = await db.select({ board: boards }).from(meetingBoards).innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, meetingBoards.boardId))).where(eq(meetingBoards.meetingId, meetingId));
  const result = [];
  for (const { board } of rows) if (await canAccessBoard(user, board)) result.push(board);
  return result;
}
const DOCUMENT_MIME = ["application/pdf", "image/png", "image/jpeg"];
/** Höchstzahl an Unterlagen je TOP bzw. persönlichem Thema (auch für Vorschläge mit Dateikopien). */
export const MAX_TOPIC_DOCUMENTS = 30;
async function assertDocumentCapacity(tx: Tx, topicId: number) {
  const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId, topicId)));
  if ((count?.n ?? 0) >= MAX_TOPIC_DOCUMENTS) throw new MeetingError(`Je TOP sind höchstens ${MAX_TOPIC_DOCUMENTS} Unterlagen möglich.`);
}
export async function addMeetingDocument(user: User, topicId: number, file: File, disclose: boolean) {
  await requireTopic(user, topicId, true);
  if (!disclose) throw new MeetingError("Bitte die Freigabe als Sitzungsunterlage bestätigen.");
  const invalid = await validateUploadContent(file, DOCUMENT_MIME);
  if (invalid || !file.size) throw new MeetingError(invalid || "Bitte eine Datei auswählen.");
  const saved = await saveNamedFile(`meeting-topics/${topicId}`, file);
  try {
    await editTopic(user, topicId, async tx => {
      await assertDocumentCapacity(tx, topicId);
      await tx.insert(meetingDocuments).values({ topicId, filename: saved.filename, path: saved.relPath, mime: saved.mime, size: saved.size, uploadedBy: user.id });
    });
  } catch (error) { await deleteStoredFile(saved.relPath); throw error; }
}
export async function copyCardDocument(user: User, topicId: number, attachmentId: number, disclose: boolean) {
  await requireTopic(user, topicId, true);
  if (!disclose) throw new MeetingError("Bitte die eigenständige Freigabe der Dateikopie bestätigen.");
  // One message for missing, foreign, hidden and unsuitable files: no probing of attachment IDs or kinds.
  const unavailable = () => new MeetingError("Diese Datei kann nicht übernommen werden.");
  if (!Number.isSafeInteger(attachmentId) || attachmentId < 1 || attachmentId > 2147483647) throw unavailable();
  const [attachment] = await db.select().from(attachments).where(trashAnd(activeRows.attachments, eq(attachments.id, attachmentId)));
  if (!attachment) throw unavailable();
  const { board } = await readableCard(user, attachment.cardId, true).catch(() => { throw unavailable(); });
  const [link] = await db.select().from(meetingTopicCards).where(and(eq(meetingTopicCards.topicId, topicId), eq(meetingTopicCards.cardId, attachment.cardId)));
  if (!link || attachment.kind === "student_card" || !DOCUMENT_MIME.includes(attachment.mime) || !isCardAttachmentVisible(attachment, await getVisibleFieldKeys(board.id))) throw unavailable();
  const bytes = await readFile(absPath(attachment.path));
  if (bytes.length > 25 * 1024 * 1024) throw new MeetingError("Datei zu groß.");
  if (!(await verifyStoredApplicationPdf(attachment.id, bytes))) {
    throw new MeetingError("Die Quelldatei ist beschädigt oder wurde verändert und kann nicht übernommen werden.");
  }
  const saved = await saveNamedBuffer(`meeting-topics/${topicId}`, attachment.filename, bytes, attachment.mime);
  try {
    await editTopic(user, topicId, async (tx, _topic, live) => {
      const { board: currentBoard } = await readableCard(live, attachment.cardId, true, tx);
      const [currentAttachment] = await tx.select().from(attachments).where(trashAnd(activeRows.attachments, eq(attachments.id, attachmentId)));
      const [currentLink] = await tx.select().from(meetingTopicCards).where(and(eq(meetingTopicCards.topicId, topicId), eq(meetingTopicCards.cardId, attachment.cardId)));
      if (!currentLink || !currentAttachment || currentAttachment.path !== attachment.path || currentAttachment.kind === "student_card" || !isCardAttachmentVisible(currentAttachment, await getVisibleFieldKeys(currentBoard.id, tx))) throw new MeetingError("Die Quelldatei wurde geändert oder ist nicht mehr freigegeben.");
      await assertDocumentCapacity(tx, topicId);
      await tx.insert(meetingDocuments).values({ topicId, filename: saved.filename, path: saved.relPath, mime: saved.mime, size: saved.size, uploadedBy: user.id });
    });
  } catch (error) { await deleteStoredFile(saved.relPath); throw error; }
}
export async function topicDocuments(user: User, topicId: number) {
  await requireTopic(user, topicId);
  return db.select({ id: meetingDocuments.id, filename: meetingDocuments.filename, mime: meetingDocuments.mime, size: meetingDocuments.size }).from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId, topicId)));
}
export async function removeMeetingDocument(user: User, id: number) {
  // Missing documents and documents of inaccessible TOPs share one answer.
  const unavailable = () => new MeetingError("Datei nicht verfügbar.");
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) throw unavailable();
  const [doc] = await db.select().from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.id, id)));
  if (!doc) throw unavailable();
  await requireTopic(user, doc.topicId).catch(() => { throw unavailable(); });
  await editTopic(user, doc.topicId, async tx => {
    await tx.delete(meetingDocuments).where(and(eq(meetingDocuments.id, id), eq(meetingDocuments.topicId, doc.topicId)));
  });
  await deleteStoredFile(doc.path);
}
export async function deleteTopic(user: User, id: number) {
  try { await moveToTrash(user,"topic",id,"LÖSCHEN"); }
  catch (error) {
    if (error instanceof MeetingError) throw error;
    if (error instanceof Error && error.name === "TrashError") throw new MeetingError(error.message);
    throw error;
  }
}

export async function deleteMeeting(user: User, id: number) {
  try { await moveToTrash(user,"meeting",id,"LÖSCHEN"); }
  catch (error) {
    if (error instanceof MeetingError) throw error;
    if (error instanceof Error && error.name === "TrashError") throw new MeetingError(error.message);
    throw error;
  }
}

export async function saveArea(user: User, id: number | null, name: string, description: string) {
  const { sanitizeSingleLine, sanitizeMultiLine } = await import("@/lib/text");
  name=sanitizeSingleLine(name);description=sanitizeMultiLine(description);
  if(!name||name.length>200||description.length>5000||!user.isActive)throw new MeetingError("Bitte einen Bereichsnamen angeben (max. 200 Zeichen).");
  if(id==null){const [area]=await db.insert(meetingAreas).values({name,description,ownerId:user.id}).returning();return area.id;}
  await requireArea(user,id,"settings");
  await db.transaction(async tx=>{await lockAreaSettings(tx,user,id);await tx.update(meetingAreas).set({name,description}).where(eq(meetingAreas.id,id));await tx.update(meetings).set({committee:name,revision:sql`${meetings.revision}+1`}).where(and(activeRows.meetings,eq(meetings.areaId,id)));});
  return id;
}

/** Adopt an author's direct withdrawn submission without changing its session state. */
export async function personalTopicForAction(user:User,id:number):Promise<number>{
  const {topic,meeting}=await requireTopic(user,id);
  if(topic.createdBy!==user.id)throw new MeetingError("Nur die einreichende Person kann ihr eigenes Thema verwalten.");
  if(!meeting)return id;
  if(topic.state!=="withdrawn")throw new MeetingError("Nur zurückgezogene Sitzungsthemen können von hier erneut vorgeschlagen werden.");
  if(topic.originTopicId!=null){const original=await requireTopic(user,topic.originTopicId);if(original.meeting||original.topic.createdBy!==user.id)throw new MeetingError("Kein Zugriff.");return original.topic.id;}
  if(topic.parentId!=null)await requireTopic(user,topic.parentId);
  const links=await visibleTopicLinks(user,id),files:Awaited<ReturnType<typeof saveNamedBuffer>>[]=[];
  try{
    const docs=await db.select().from(meetingDocuments).where(trashAnd(activeRows.meetingDocuments, eq(meetingDocuments.topicId,id)));
    for(const doc of docs)files.push(await saveNamedBuffer("meeting-topics/personal",doc.filename,await readFile(absPath(doc.path)),doc.mime));
    await requireTopic(user,id);
    const result=await db.transaction(async tx=>{
      const [liveArea]=await tx.select().from(meetingAreas).where(and(activeRows.meetingAreas,eq(meetingAreas.id,meeting.areaId))).for("share");
      const [liveMeeting]=await tx.select().from(meetings).where(trashAnd(activeRows.meetings,eq(meetings.id,meeting.id))).for("share");
      const [live]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
      if(!live?.isActive||live.isSystem||!liveArea||!liveMeeting||!await areaAccessLevel(live,liveArea,tx))throw new MeetingError("Kein Zugriff.");
      if(liveMeeting.state==="closed"&&!await canConfigureAreaSettings(live,liveArea,tx))throw new MeetingError("Die Sitzung ist abgeschlossen.");
      const [fresh]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,id))).for("update");
      if(!fresh||fresh.meetingId!==liveMeeting.id||fresh.createdBy!==live.id||fresh.state!=="withdrawn")throw new MeetingError("Das Thema wurde geändert. Bitte neu laden.");
      const [freshParent]=fresh.parentId==null?[]:await tx.select({confidential:meetingTopics.confidential}).from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,fresh.parentId)));
      const effectiveConfidential=fresh.confidential||!!freshParent?.confidential;
      if(effectiveConfidential&&!canManageArea(live,liveArea))throw new MeetingError("Kein Zugriff.");
      if(fresh.originTopicId!=null){
        const original=await requireTopic(live,fresh.originTopicId,false,tx);
        if(original.meeting||original.topic.createdBy!==live.id)throw new MeetingError("Kein Zugriff.");
        return {id:fresh.originTopicId,created:false};
      }
      const [root]=await tx.insert(meetingTopics).values({title:fresh.title,description:fresh.description,motion:fresh.motion,presenter:fresh.presenter,kind:fresh.kind,durationMinutes:fresh.durationMinutes,confidential:effectiveConfidential,createdBy:live.id,state:"proposed"}).returning({id:meetingTopics.id});
      for(const file of files)await tx.insert(meetingDocuments).values({topicId:root.id,filename:file.filename,path:file.relPath,mime:file.mime,size:file.size,uploadedBy:live.id});
      for(const link of links){
        const allowed=await readableCard(live,link.id,false,tx).then(()=>true,()=>false);
        if(allowed)await tx.insert(meetingTopicCards).values({topicId:root.id,cardId:link.id});
      }
      await tx.update(meetingTopics).set({originTopicId:root.id,previousTopicId:root.id}).where(eq(meetingTopics.id,id));
      return {id:root.id,created:true};
    });
    if(!result.created)for(const file of files)await deleteStoredFile(file.relPath);
    return result.id;
  }catch(error){for(const file of files)await deleteStoredFile(file.relPath);throw error;}
}
/** Only the private author may close their withdrawn topic; the session record stays withdrawn. */
export async function resolvePersonalTopic(user:User,id:number){
  id=await personalTopicForAction(user,id);
  const {topic,meeting}=await requireTopic(user,id);
  if(meeting||topic.createdBy!==user.id)throw new MeetingError("Nur die einreichende Person kann ihr eigenes Thema als erledigt markieren.");
  await db.transaction(async tx=>{
    const [live]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
    if(!live?.isActive||live.isSystem||live.sessionVersion!==user.sessionVersion)throw new MeetingError("Kein Zugriff.");
    const [root]=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.id,id))).for("update");
    if(!root||root.resolvedAt)return;
    if(root.meetingId!=null||root.createdBy!==live.id)throw new MeetingError("Kein Zugriff.");
    const occurrences=await tx.select().from(meetingTopics).where(trashAnd(activeRows.meetingTopics, eq(meetingTopics.originTopicId,id))).orderBy(sql`${meetingTopics.id} desc`);
    if(occurrences[0])await requireTopic(live,occurrences[0].id,false,tx);
    if(occurrences.some(t=>!t.transferred&&["proposed","scheduled"].includes(t.state))||occurrences[0]?.state!=="withdrawn")throw new MeetingError("Nur ein aktuell zurückgezogenes Thema ohne aktive Einplanung kann als erledigt markiert werden.");
    await tx.update(meetingTopics).set({resolvedAt:new Date()}).where(eq(meetingTopics.id,id));
    await tx.insert(meetingTopicActivity).values({originTopicId:id,topicId:occurrences[0].id,state:"resolved"});
  });
}

export async function saveAgendaSettings(user: User, areaId: number, raw: unknown) {
  await requireArea(user,areaId,"settings");
  const parsed=agendaSettingsInput.safeParse(raw);
  if(!parsed.success)throw new MeetingError("Bitte gültige Nummerierungen und eine Bereichsreihenfolge wählen.");
  await db.transaction(async tx=>{
    await lockAreaSettings(tx,user,areaId);
    await tx.update(meetingAreas).set(parsed.data).where(eq(meetingAreas.id,areaId));
    await tx.update(meetings).set({revision:sql`${meetings.revision}+1`}).where(and(activeRows.meetings,eq(meetings.areaId,areaId)));
  });
}
