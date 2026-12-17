// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { TRASH_RETENTION_MS } from "@/lib/trash-retention";
import { drizzle } from "drizzle-orm/node-postgres";
import { pool, schema } from "@/lib/db";
import type { PoolClient } from "pg";
import type { User } from "@/lib/db/schema";
import { isDbId } from "@/lib/db-id";
import { deleteConfirmationError } from "@/lib/confirmation";
import { absPath } from "@/lib/attachments";
import { unlink } from "node:fs/promises";
import { authorizeAttachmentTrash, attachmentTrashContext, prehashCardFiles } from "@/lib/attachment-trash";
import { authorizeCardTrash, BOARD_TRASH_ENTRY_MISSING, trashEntryBoardId } from "@/lib/card-trash";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { TrashError } from "@/lib/trash-error";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, SYSTEM_ACTOR, userActor, type FileHashes } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
export { TrashError } from "@/lib/trash-error";
import { canManageMeeting, MeetingError, requireMeeting, requireTopic } from "@/lib/meetings/access";

export const trashKinds = {
 attachment:{table:"attachments",label:"Datei"},card:{table:"cards",label:"Karte"},
 board:{table:"boards",label:"Board"},finance:{table:"finance_boards",label:"Finanzübersicht"},inventory:{table:"inventory_boards",label:"Inventar"},cashbook:{table:"cashbooks",label:"Kassenbuch"},
 group:{table:"groups",label:"Gruppe"},account:{table:"accounts",label:"Konto"},priority:{table:"priorities",label:"Priorität"},location:{table:"locations",label:"Standort"},feedback:{table:"feedback_areas",label:"Feedback-Bereich"},
 board_template:{table:"board_templates",label:"Boardvorlage"},finance_template:{table:"finance_templates",label:"Finanzvorlage"},meeting_template:{table:"meeting_area_templates",label:"Sitzungsbereichsvorlage"},meeting_area:{table:"meeting_areas",label:"Sitzungsbereich"},meeting:{table:"meetings",label:"Sitzung"},topic:{table:"meeting_topics",label:"Thema / TOP"},
 resolution_register:{table:"resolution_registers",label:"Beschlussregister"},resolution:{table:"resolutions",label:"Beschluss"},
} as const;
export type TrashKind = keyof typeof trashKinds;
type ResourceRow = {id:number;register_id?:number;number?:string;legacy_sources?:boolean;account_id?:number|null;year?:number|null;board_id?:number;locked_at?:Date|null;owner_id?:number;name?:string;title?:string;label?:string;is_application_board?:boolean;inventory_board_id?:number|null;revision?:number;is_finance_topic?:boolean;is_finance_item?:boolean;confidential?:boolean;area_id?:number;parent_id?:number|null;meeting_id?:number|null;loan_board_id?:number|null;loan_active_status_id?:number|null;loan_returned_status_id?:number|null};
type TrashContext = {boards?:number[];tracking?:{inventoryId:number;activeStatusId:number|null;returnedStatusId:number|null;links:{id:number;card_id:number}[]};children?:{id:number;parent_id:number;confidential:boolean;snapshot:Record<string,unknown>}[];purgeScope?:Record<string,number[]>};
type TrashRow = {id:number;kind:TrashKind;entity_id:number;deleted_at:Date;expires_at:Date;state:string;context:TrashContext;cleanup_paths:string[]};

const TRASH_ENTRY_UNAVAILABLE = "Der Eintrag ist nicht verfügbar oder liegt bereits im Papierkorb.";
function kindInfo(kind:TrashKind){if(!Object.hasOwn(trashKinds,kind))throw new TrashError("Ungültiger Papierkorb-Eintrag.");return trashKinds[kind];}
async function liveUser(client:PoolClient,user:User,admin=false){
 const row=(await client.query("select * from users where id=$1 and is_active=true and is_system=false for share",[user.id])).rows[0];
 if(!row||row.session_version!==user.sessionVersion||(admin&&row.role!=="admin"))throw new TrashError("Nur Administrationskonten dürfen diese Aktion ausführen.");
 return {...user,role:row.role,isActive:row.is_active,sessionVersion:row.session_version} as User;
}
async function owns(client:PoolClient,user:User,kind:"board"|"finance"|"inventory",row:Pick<ResourceRow,"id"|"owner_id">){if(user.role==="admin"||row.owner_id===user.id)return true;const table=kind==="board"?"board_owners":kind==="finance"?"finance_board_owners":"inventory_board_owners";return !!(await client.query(`select 1 from ${table} where board_id=$1 and user_id=$2`,[row.id,user.id])).rowCount;}
async function lockMeetingParent(client:PoolClient,kind:TrashKind,id:number){
 if(kind!=="topic"&&kind!=="meeting")return null;
 const identity=(await client.query(kind==="topic"?"select meeting_id from meeting_topics where id=$1":"select id as meeting_id from meetings where id=$1",[id])).rows[0];
 if(identity?.meeting_id==null)return null;
 const meeting=(await client.query("select area_id from meetings where id=$1",[identity.meeting_id])).rows[0];
 if(meeting){await client.query("select id from meeting_areas where id=$1 for share",[meeting.area_id]);await client.query("select id from meetings where id=$1 for update",[identity.meeting_id]);}
 return identity.meeting_id as number;
}
async function authorize(client:PoolClient,user:User,kind:TrashKind,row:ResourceRow){
 if(kind==="card"){
  await authorizeCardTrash(client,user,{boardId:row.board_id});
  if(row.locked_at)throw new TrashError("Diese Karte ist dauerhaft gesperrt und kann nicht gelöscht werden.");
 }else if(kind==="board"){
  if(row.is_application_board&&user.role!=="admin")throw new TrashError("Antragsboards dürfen nur durch Administrationskonten gelöscht werden.");
  if(row.inventory_board_id!=null){const inv=(await client.query<ResourceRow>("select * from inventory_boards where id=$1 and deleted_at is null",[row.inventory_board_id])).rows[0];if(!inv||!await owns(client,user,"inventory",inv))throw new TrashError("Kein Verwaltungszugriff auf das Inventar.");}
  else if(!await owns(client,user,"board",row))throw new TrashError("Kein Verwaltungszugriff auf dieses Board.");
 }else if(kind==="finance"){if(user.role!=="admin")throw new TrashError("Finanzübersichten dürfen nur durch Administrationskonten im Admin-Panel gelöscht werden.");}
 else if(kind==="inventory"){if(!await owns(client,user,kind,row))throw new TrashError("Kein Verwaltungszugriff.");}
 else if(kind==="cashbook"){if(user.role!=="admin")throw new TrashError("Kassenbücher dürfen nur durch Administrationskonten gelöscht werden.");}
 else if(kind==="meeting_area"){if(user.role!=="admin"&&row.owner_id!==user.id)throw new TrashError(TRASH_ENTRY_UNAVAILABLE);}
 else if(kind==="resolution"){const level=await resolutionLevel(client,user,row.register_id!);
  // Ohne Lesezugriff wie ein fehlender Eintrag (keine Bestätigung nicht öffentlicher Beschluss-IDs).
  if(level===null)throw new TrashError(TRASH_ENTRY_UNAVAILABLE);
  if(level!=="write")throw new TrashError("Kein Schreibzugriff auf dieses Beschlussregister.");}
 else if(kind==="meeting"){
  const txDb=drizzle(client,{schema});
  try{await requireMeeting(user,row.id,"manage",txDb);}
  catch(error){if(error instanceof MeetingError)throw new TrashError(TRASH_ENTRY_UNAVAILABLE);throw error;}
 }
 else if(kind==="topic"){
  const txDb=drizzle(client,{schema});
  try{await requireTopic(user,row.id,true,txDb);}
  catch(error){if(error instanceof MeetingError)throw new TrashError(TRASH_ENTRY_UNAVAILABLE);throw error;}
 }
 else if(kind.endsWith("_template")){if(!["admin","template_manager"].includes(user.role))throw new TrashError("Keine Vorlagenverwaltung.");}
 else if(user.role!=="admin")throw new TrashError("Nur Administrationskonten dürfen diese Aktion ausführen.");
}
async function routingBlocker(client:PoolClient,boardIds:number[]){if(!boardIds.length)return;for(const table of ["locations","feedback_areas"]){const row=(await client.query(`select name from ${table} where target_board_id=any($1) and deleted_at is null limit 1`,[boardIds])).rows[0];if(row)throw new TrashError(`Ein Standort oder Feedback-Bereich („${row.name}“) verwendet dieses Board. Bitte zuerst das Routing umstellen.`);}}
/** Live-Zugriffsstufe auf ein Unterregister des Beschlussregisters (lib/resolutions/access.ts). */
async function resolutionLevel(client:PoolClient,user:User,registerId:number):Promise<"read"|"write"|null>{
 if(!(await client.query("select 1 from resolution_registers where id=$1 and deleted_at is null for share",[registerId])).rowCount)return null;
 if(user.role==="admin")return "write";
 const rows=(await client.query("select a.access_level from resolution_register_access a where a.register_id=$1 and (a.user_id=$2 or a.group_id in (select ug.group_id from user_groups ug join groups g on g.id=ug.group_id and g.deleted_at is null where ug.user_id=$2))",[registerId,user.id])).rows;
 return rows.some(row=>row.access_level==="write")?"write":rows.length?"read":null;
}
export async function moveToTrash(user:User,kind:TrashKind,id:number,confirmation:unknown,options:{revision?:number;trackingInventoryId?:number;expectedBoardId?:number;cashbookName?:unknown;financeName?:unknown;boardName?:unknown;inventoryName?:unknown;areaName?:unknown;entityName?:unknown}={}){
 if(kind==="attachment")throw new TrashError("Dateien bitte über die Karte in den Board-Papierkorb verschieben.");
 const error=deleteConfirmationError(confirmation);if(error)throw new TrashError(error.error);
 const {table}=kindInfo(kind);if(!isDbId(id))throw new TrashError("Ungültiger Eintrag.");
 const client=await pool.connect();
 try{
  await client.query("BEGIN");user=await liveUser(client,user);
  const tracking=options.trackingInventoryId==null?null:(await client.query<ResourceRow>("select * from inventory_boards where id=$1 and deleted_at is null for update",[options.trackingInventoryId])).rows[0];
  const cardBoard=kind==="card"?(await client.query("select board_id from cards where id=$1",[id])).rows[0]?.board_id:null;
  if(cardBoard!=null)await client.query("select id from boards where id=$1 for share",[cardBoard]);
  const lockedMeetingId=await lockMeetingParent(client,kind,id);
  const row=(await client.query<ResourceRow>(`select * from ${table} where id=$1 and deleted_at is null for update`,[id])).rows[0];if(!row)throw new TrashError("Der Eintrag ist nicht verfügbar oder liegt bereits im Papierkorb.");
  if(kind==="topic"&&(row.meeting_id??null)!==lockedMeetingId)throw new TrashError("Das Thema wurde zwischenzeitlich verschoben. Bitte neu laden.");
  // REST/MCP: boardbeschränkte Freigaben dürfen nur Karten des geprüften Boards löschen.
  if(kind==="card"&&options.expectedBoardId!=null&&row.board_id!==options.expectedBoardId)throw new TrashError("Die Karte wurde zwischenzeitlich verschoben. Bitte neu laden.");
  await authorize(client,user,kind,row);
  // Gesperrte Haushaltsjahr-Bestände und das Archiv sind unlöschbar (Migration 0119).
  const closedRow=(kind==="board"||kind==="finance"||kind==="cashbook")&&(row as {closed_at?:Date|null}).closed_at!=null;
  const closedCardBoard=kind==="card"&&cardBoard!=null&&(await client.query("select 1 from boards where id=$1 and closed_at is not null",[cardBoard])).rowCount;
  if(closedRow||closedCardBoard)throw new TrashError("Gesperrte oder archivierte Inhalte eines Haushaltsjahres können nicht gelöscht werden.");
  // Antragsboards eines Haushaltsjahres gehören dem System und verschwinden nur mit dem ganzen (leeren) Jahr.
  if(kind==="board"&&(row as {fiscal_year_id?:number|null}).fiscal_year_id!=null)throw new TrashError("Antragsboards eines Haushaltsjahres gehören dem System und können nur zusammen mit dem ganzen Jahr gelöscht werden, solange es leer ist.");
  // Kassenbuch und Finanzübersicht eines Jahreskontos verschwinden nur zusammen mit dem Konto (Jahre-Übersicht).
  if((kind==="cashbook"||kind==="finance")&&row.account_id!=null&&row.year!=null&&(await client.query("select 1 from fiscal_years y join fiscal_year_accounts a on a.fiscal_year_id=y.id where y.year=$1 and a.account_id=$2",[row.year,row.account_id])).rowCount)throw new TrashError("Gehört zu einem Konto eines Haushaltsjahres und kann nur in der Jahre-Übersicht über „Konto aus dem Jahr entfernen“ gelöscht werden, solange es leer ist.");
  if(kind==="cashbook"&&(typeof options.cashbookName!=="string"||options.cashbookName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen des Kassenbuchs exakt eingeben. Wurde es umbenannt, bitte neu laden.");
  if(kind==="finance"&&(typeof options.financeName!=="string"||options.financeName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen der Finanzübersicht exakt eingeben. Wurde sie umbenannt, bitte neu laden.");
  if(kind==="board"&&row.inventory_board_id==null&&(typeof options.boardName!=="string"||options.boardName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen des Boards exakt eingeben. Wurde es umbenannt, bitte neu laden.");
  if(kind==="inventory"&&(typeof options.inventoryName!=="string"||options.inventoryName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen des Inventars exakt eingeben. Wurde es umbenannt, bitte neu laden.");
  if(kind==="meeting_area"&&(typeof options.areaName!=="string"||options.areaName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen des Sitzungsbereichs exakt eingeben. Wurde er umbenannt, bitte neu laden.");
  if((kind==="group"||kind.endsWith("_template")||kind==="resolution_register")&&(typeof options.entityName!=="string"||options.entityName!==row.name))throw new TrashError("Bitte den aktuellen vollständigen Namen exakt eingeben. Wurde der Eintrag umbenannt, bitte neu laden.");
  if(options.revision!==undefined&&row.revision!==options.revision)throw new TrashError("Der Eintrag wurde zwischenzeitlich geändert. Bitte neu laden.");
  const context:TrashContext & {boardId?:number}={};
  if(kind==="resolution")await client.query("insert into resolution_activity(resolution_id,user_id,type,detail) values($1,$2,'trashed','Beschluss in den Papierkorb verschoben.')",[id,user.id]);
  if(kind==="card"){if(cardBoard!==row.board_id)throw new TrashError("Die Karte wurde zwischenzeitlich verschoben. Bitte neu laden.");context.boardId=row.board_id;await client.query("insert into card_activity(card_id,user_id,type,detail) values($1,$2,'card_trashed','Karte in den Board-Papierkorb verschoben.')",[id,user.id]);}
  if(kind==="board"){
   await routingBlocker(client,[id]);
   if(row.inventory_board_id!=null){
    if(!tracking||tracking.id!==row.inventory_board_id||tracking.loan_board_id!==id)throw new TrashError("Bitte das Leihvorgang-Board über die Inventar-Einstellungen entfernen.");
    const links=(await client.query("select id,card_id from inventory_loans where card_id in(select id from cards where board_id=$1) order by id for update",[id])).rows;
    context.tracking={inventoryId:tracking.id,activeStatusId:tracking.loan_active_status_id??null,returnedStatusId:tracking.loan_returned_status_id??null,links};
    await client.query("update inventory_loans set card_id=null where id=any($1)",[links.map(link=>link.id)]);
    await client.query("update inventory_boards set loan_board_id=null,loan_active_status_id=null,loan_returned_status_id=null where id=$1",[tracking.id]);
   }
  }
  if(kind==="inventory"){
   const children=(await client.query("select id from boards where inventory_board_id=$1 and deleted_at is null order by id for update",[id])).rows.map(row=>row.id);
   await routingBlocker(client,children);context.boards=children;
  }
  if(kind==="account"){
   const used=(await client.query("select 1 from card_budget_positions where account_id=$1 union all select 1 from card_budget_plans where allocations @> jsonb_build_array(jsonb_build_object('accountId',$1::integer)) union all select 1 from card_budget_plan_corrections where before_allocations @> jsonb_build_array(jsonb_build_object('accountId',$1::integer)) or after_allocations @> jsonb_build_array(jsonb_build_object('accountId',$1::integer)) union all select 1 from finance_board_sources where account_id=$1 union all select 1 from finance_boards where account_id=$1 union all select 1 from finance_board_accounts where account_id=$1 union all select 1 from finance_board_expense_accounts where account_id=$1 union all select 1 from cashbooks where account_id=$1 union all select 1 from board_accounts where account_id=$1 union all select 1 from fiscal_year_accounts where account_id=$1 union all select 1 from cards where account_id=$1 union all select 1 from boards where default_account_id=$1 limit 1",[id])).rowCount;
   if(used)throw new TrashError("Dieses Konto wird in Haushaltspositionen, Einplanungen, Finanzübersichten, Kassenbüchern, Haushaltsjahren, Karten oder Boards verwendet. Bitte dort zuerst ein anderes Konto zuordnen.");
  }
  if(kind==="topic"){
   const children=(await client.query("select id,parent_id,confidential from meeting_topics where parent_id=$1 and deleted_at is null order by id for update",[id])).rows;
   if(row.is_finance_topic&&children.length){
    // Nur vertrauliche Unter-TOPs: Für Personen ohne Verwaltungsrecht wie ein fehlender Zugriff (kein Hinweis auf sie).
    const txDb=drizzle(client,{schema});
    const hiddenOnly=children.every(child=>child.confidential)&&row.meeting_id!=null&&!canManageMeeting(user,await requireMeeting(user,row.meeting_id,"read",txDb));
    throw new TrashError(hiddenOnly?"Kein Zugriff.":"Bitte zuerst die Unter-TOPs entfernen.");
   }
   const detached=(await client.query("update meeting_topics set parent_id=null,confidential=confidential or $2 where id=any($1) returning id,to_jsonb(meeting_topics) as snapshot",[children.map(child=>child.id),!!row.confidential])).rows;
   context.children=children.map(child=>({...child,snapshot:detached.find(after=>after.id===child.id)!.snapshot}));
   if(row.meeting_id!=null)await client.query("update meetings set revision=revision+1 where id=$1",[row.meeting_id]);
  }
  const deletedAt=new Date(),expiresAt=new Date(deletedAt.getTime()+TRASH_RETENTION_MS);
  const label=kind==="resolution"?`${row.number} · ${row.title}`:String(row.name??row.title??row.label??`#${id}`);
  const entry=(await client.query("insert into trash_entries(kind,entity_id,label,deleted_by,deleted_at,expires_at,context) values ($1,$2,$3,$4,$5,$6,$7) returning id",[kind,id,label,user.id,deletedAt,expiresAt,JSON.stringify(context)])).rows[0];
  await client.query("select set_config('orlina.trash_move',$1,true)",[String(entry.id)]);
  await client.query(`update ${table} set deleted_at=$1 where id=$2`,[deletedAt,id]);
  if(kind==="inventory"&&context.boards?.length)await client.query("update boards set deleted_at=$1 where id=any($2)",[deletedAt,context.boards]);
  await client.query("COMMIT");return entry.id as number;
 }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}
export async function restoreTrashEntry(user:User,id:number,confirmation:unknown){
 if(!isDbId(id))throw new TrashError("Ungültiger Eintrag.");
 if(typeof confirmation!=="string"||confirmation.trim()!=="WIEDERHERSTELLEN")throw new TrashError("Bitte WIEDERHERSTELLEN genau so eingeben.");
 const client=await pool.connect();try{
  await client.query("BEGIN");await liveUser(client,user,true);
  const entry=(await client.query<TrashRow>("select * from trash_entries where id=$1 for update",[id])).rows[0];
  if(!entry||entry.state!=="trashed")throw new TrashError("Dieser Eintrag kann nicht wiederhergestellt werden.");
  if(new Date(entry.expires_at).getTime()<=Date.now())throw new TrashError("Die Wiederherstellungsfrist von 30 Tagen ist abgelaufen.");
  if(entry.kind==="attachment"||entry.kind==="card")throw new TrashError("Dateien und Karten bitte im Papierkorb des zugehörigen Boards wiederherstellen.");
  const lockedMeetingId=await lockMeetingParent(client,entry.kind,entry.entity_id);
  const info=kindInfo(entry.kind),row=(await client.query<ResourceRow>(`select * from ${info.table} where id=$1 for update`,[entry.entity_id])).rows[0];if(!row)throw new TrashError("Die ursprünglichen Daten sind nicht mehr vorhanden.");
  if(entry.kind==="topic"&&(row.meeting_id??null)!==lockedMeetingId)throw new TrashError("Das Thema wurde zwischenzeitlich verschoben. Bitte neu laden.");
  const context=entry.context;
  let restoreConfidentialParent=false;
  if(entry.kind==="topic"&&row.parent_id!=null){const parent=(await client.query("select deleted_at,is_finance_topic,confidential from meeting_topics where id=$1",[row.parent_id])).rows[0];if(!parent||parent.deleted_at||row.is_finance_item&&!parent.is_finance_topic)throw new TrashError("Bitte zuerst den zugehörigen übergeordneten TOP wiederherstellen bzw. wieder als Finanzanträge-TOP einrichten.");restoreConfidentialParent=!!parent.confidential;}
  if(entry.kind==="finance"&&!row.legacy_sources&&(await client.query("select 1 from finance_boards where id<>$1 and deleted_at is null and not legacy_sources and account_id=$2 and year=$3",[row.id,row.account_id,row.year])).rowCount)throw new TrashError("Für dieses Konto und Jahr gibt es inzwischen eine andere Finanzübersicht. Bitte diese zuerst entfernen.");
  if(entry.kind==="cashbook"&&row.account_id!=null&&(await client.query("select 1 from cashbooks where id<>$1 and deleted_at is null and account_id=$2 and year=$3",[row.id,row.account_id,row.year])).rowCount)throw new TrashError("Für dieses Konto und Jahr gibt es inzwischen ein anderes Kassenbuch. Bitte dieses zuerst entfernen.");
  if(entry.kind==="board"&&row.inventory_board_id!=null){if(!(await client.query("select 1 from inventory_boards where id=$1 and deleted_at is null for share",[row.inventory_board_id])).rowCount)throw new TrashError("Bitte zuerst das zugehörige Inventar wiederherstellen.");}
  if(entry.kind==="meeting"||entry.kind==="topic"&&row.meeting_id!=null){const areaId=entry.kind==="meeting"?row.area_id:(await client.query("select area_id from meetings where id=$1",[row.meeting_id])).rows[0]?.area_id;if(areaId==null||!(await client.query("select 1 from meeting_areas where id=$1 and deleted_at is null",[areaId])).rowCount)throw new TrashError("Bitte zuerst den zugehörigen Sitzungsbereich wiederherstellen.");}
  if(entry.kind==="topic"&&row.meeting_id!=null){const meeting=(await client.query<{state:string}>("select state from meetings where id=$1 and deleted_at is null",[row.meeting_id])).rows[0];if(!meeting)throw new TrashError("Bitte zuerst die zugehörige Sitzung wiederherstellen.");if(meeting.state==="closed")throw new TrashError("Die zugehörige Sitzung ist abgeschlossen. Bitte zuerst die Sitzung wieder öffnen.");}
  if(entry.kind==="resolution"&&!(await client.query("select 1 from resolution_registers where id=$1 and deleted_at is null",[row.register_id])).rowCount)throw new TrashError("Bitte zuerst das zugehörige Beschlussregister wiederherstellen.");
  if(context.tracking){
   const tracking=context.tracking,inv=(await client.query<ResourceRow>("select * from inventory_boards where id=$1 and deleted_at is null for update",[tracking.inventoryId])).rows[0];
   if(!inv||inv.loan_board_id!=null)throw new TrashError("Das Inventar ist nicht verfügbar oder hat bereits ein anderes Aufgabentrackingboard. Bitte dieses zuerst entfernen.");
   for(const link of tracking.links){const loan=(await client.query("select card_id from inventory_loans where id=$1 for update",[link.id])).rows[0];if(loan&&loan.card_id!=null)throw new TrashError("Ein Leihvorgang wurde inzwischen einem anderen Board zugeordnet.");}
  }
  await client.query("select set_config('orlina.trash_restore',$1,true)",[String(entry.id)]);
  await client.query(`update ${info.table} set deleted_at=null where id=$1`,[entry.entity_id]);
  if(entry.kind==="board"&&row.inventory_board_id!=null)await client.query("update boards b set owner_id=i.owner_id from inventory_boards i where b.id=$1 and i.id=b.inventory_board_id and b.owner_id<>i.owner_id",[entry.entity_id]);
  if(restoreConfidentialParent&&!row.confidential)await client.query("update meeting_topics set confidential=true where id=$1",[entry.entity_id]);
  // Routing kommt deaktiviert zurück: Ziel, Pflichtfelder und Pflichtspalten können sich im
  // Papierkorb geändert haben; das Aktivieren prüft sie erneut.
  if(entry.kind==="location"||entry.kind==="feedback")await client.query(`update ${info.table} set enabled=false where id=$1`,[entry.entity_id]);
  if(context.boards?.length)await client.query("update boards set deleted_at=null where id=any($1) and deleted_at=$2",[context.boards,entry.deleted_at]);
  if(context.tracking){const t=context.tracking;await client.query("update inventory_boards set loan_board_id=$1,loan_active_status_id=$2,loan_returned_status_id=$3 where id=$4",[entry.entity_id,t.activeStatusId,t.returnedStatusId,t.inventoryId]);for(const link of t.links)await client.query("update inventory_loans set card_id=$1 where id=$2 and card_id is null",[link.card_id,link.id]);}
  if(context.children?.length)for(const child of context.children)await client.query("update meeting_topics set parent_id=$1,confidential=$4 where id=$2 and parent_id is null and deleted_at is null and to_jsonb(meeting_topics)=$3::jsonb",[entry.entity_id,child.id,JSON.stringify(child.snapshot),child.confidential]);
  if(entry.kind==="topic"&&row.meeting_id!=null)await client.query("update meetings set revision=revision+1 where id=$1",[row.meeting_id]);
  if(entry.kind==="resolution")await client.query("insert into resolution_activity(resolution_id,user_id,type,detail) values($1,$2,'restored','Beschluss aus dem Papierkorb wiederhergestellt.')",[entry.entity_id,user.id]);
  await client.query("update trash_entries set state='restored',finished_at=now(),finished_by=$2,last_error=null where id=$1",[id,user.id]);await client.query("COMMIT");
 }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}

async function purgeSnapshot(client:PoolClient,entry:TrashRow){
 if(entry.kind==="attachment")return {scope:{} as Record<string,number[]>,paths:entry.cleanup_paths};
 const scope:Record<string,number[]>={ [kindInfo(entry.kind).table]:[entry.entity_id] },paths:string[]=[];
 const ids=async(query:string,args:unknown[]) => (await client.query(query,args)).rows.map(row=>Number(row.id));
 if(entry.kind==="inventory"){scope.boards=await ids("select id from boards where inventory_board_id=$1 order by id for update",[entry.entity_id]);scope.inventory_items=await ids("select id from inventory_items where board_id=$1 order by id for update",[entry.entity_id]);paths.push(...(await client.query("select path from inventory_attachments where item_id=any($1)",[scope.inventory_items])).rows.map(row=>row.path));}
 if(entry.kind==="board")scope.boards=[entry.entity_id];
 if(entry.kind==="card")scope.cards=[entry.entity_id];
 if(scope.boards?.length){scope.cards=await ids("select id from cards where board_id=any($1) order by id for update",[scope.boards]);scope.board_statuses=await ids("select id from board_statuses where board_id=any($1) order by id for update",[scope.boards]);paths.push(...(await client.query("select path from attachments where card_id=any($1) union all select path from board_instruction_forms where board_id=any($2)",[scope.cards,scope.boards])).rows.map(row=>row.path));}
 if(entry.kind==="card")paths.push(...(await client.query("select path from attachments where card_id=$1",[entry.entity_id])).rows.map(row=>row.path));
 // Änderungs-/Ersatzentwürfe tragen eine Kopie des Studierendenausweises; die Zeile verschwindet per Kaskade mit der Karte.
 if(scope.cards?.length)paths.push(...(await client.query("select student_card_path as path from application_drafts where source_card_id=any($1) and student_card_path is not null",[scope.cards])).rows.map(row=>row.path));
 if(entry.kind==="cashbook"){
  const rows=(await client.query("select id,files from cashbook_entries where cashbook_id=$1 order by id for update",[entry.entity_id])).rows;scope.cashbook_entries=rows.map(row=>row.id);
  for(const row of rows)for(const file of row.files)if(typeof file.path==="string")paths.push(file.path);
  const supplements=(await client.query("select s.files from cashbook_supplements s join cashbook_entries e on e.id=s.entry_id where e.cashbook_id=$1",[entry.entity_id])).rows;for(const row of supplements)for(const file of row.files)if(typeof file.path==="string")paths.push(file.path);
  paths.push(...(await client.query("select w.path from cashbook_working_files w join cashbook_entries e on e.id=w.entry_id where e.cashbook_id=$1 and w.path is not null",[entry.entity_id])).rows.map(row=>row.path));
  paths.push(...(await client.query("select detail->'before'->>'templatePath' as path from cashbook_activity where cashbook_id=$1 union all select detail->'after'->>'templatePath' as path from cashbook_activity where cashbook_id=$1",[entry.entity_id])).rows.flatMap(row=>typeof row.path==="string"?[row.path]:[]));
  const book=(await client.query("select config from cashbooks where id=$1",[entry.entity_id])).rows[0];if(book?.config.templatePath)paths.push(book.config.templatePath);
 }
 if(entry.kind==="meeting_area"){
  await client.query("select id from meeting_areas where id=$1 for update",[entry.entity_id]);
  scope.meetings=await ids("select id from meetings where area_id=$1 order by id for update",[entry.entity_id]);
  scope.meeting_topics=await ids("select id from meeting_topics where meeting_id=any($1) order by id for update",[scope.meetings]);
  const area=(await client.query("select word_template_path from meeting_areas where id=$1",[entry.entity_id])).rows[0];if(area?.word_template_path)paths.push(area.word_template_path);
 }
 if(entry.kind==="meeting")scope.meeting_topics=await ids("select id from meeting_topics where meeting_id=$1 order by id for update",[entry.entity_id]);
 if(entry.kind==="topic")scope.meeting_topics=[entry.entity_id];
 if(entry.kind==="resolution_register")scope.resolutions=await ids("select id from resolutions where register_id=$1 order by id for update",[entry.entity_id]);
 if(scope.meetings?.length)paths.push(...(await client.query("select path from meeting_result_protocols where meeting_id=any($1)",[scope.meetings])).rows.map(row=>row.path));
 if(entry.kind==="meeting")paths.push(...(await client.query("select path from meeting_result_protocols where meeting_id=$1",[entry.entity_id])).rows.map(row=>row.path));
 if(scope.meeting_topics?.length)paths.push(...(await client.query("select path from meeting_documents where topic_id=any($1)",[scope.meeting_topics])).rows.map(row=>row.path));
 if(scope.cards?.length||scope.boards?.length){
  const deletedFiles=(await client.query("select cleanup_paths from trash_entries where kind='attachment' and state in ('trashed','purging') and ((context->>'cardId')=any($1) or (context->>'boardId')=any($2))",[(scope.cards??[]).map(String),(scope.boards??[]).map(String)])).rows;
  for(const row of deletedFiles)paths.push(...row.cleanup_paths);
 }

 return {scope,paths:[...new Set(paths)]};
}
async function fileStillReferenced(path:string){
 return !!(await pool.query(`select 1 where exists(select 1 from trash_entries where kind='attachment' and state='trashed' and cleanup_paths @> jsonb_build_array($1::text)) or exists(select 1 from attachments where path=$1) or exists(select 1 from inventory_attachments where path=$1) or exists(select 1 from meeting_documents where path=$1) or exists(select 1 from meeting_result_protocols where path=$1) or exists(select 1 from cashbook_working_files where path=$1) or exists(select 1 from cashbook_supplements where files @> jsonb_build_array(jsonb_build_object('path',$1::text))) or exists(select 1 from board_instruction_forms where path=$1) or exists(select 1 from form_documents where path=$1) or exists(select 1 from application_drafts where student_card_path=$1) or exists(select 1 from meeting_areas where word_template_path=$1) or exists(select 1 from users where avatar_path=$1 or signature_path=$1) or exists(select 1 from cashbooks where config->>'templatePath'=$1) or exists(select 1 from cashbook_entries where files @> jsonb_build_array(jsonb_build_object('path',$1::text)))`,[path])).rowCount;
}
/** Endgültige Löschung einer einzelnen Karte: je aktiver Datei und je Datei im
 * Datei-Papierkorb dieser Karte eine „purge"-Zeile (vor dem Löschen der Karte). */
async function logCardPurge(client:PoolClient,entry:TrashRow,user:User|null,hashes:FileHashes){
 const actor=user?userActor(user.id):SYSTEM_ACTOR,trigger=user?"manual":"expiry",reason="Karte endgültig aus dem Papierkorb gelöscht";
 const active=(await client.query("select * from attachments where card_id=$1 order by id",[entry.entity_id])).rows;
 for(const row of active){
  const file={id:row.id,cardId:row.card_id,kind:row.kind,uploadPurpose:row.upload_purpose,folderId:row.folder_id,filename:row.filename,path:row.path,mime:row.mime,size:row.size};
  await logFileEvent(client,{...cardFileFields(file),action:"purge",actor,sha256:await knownFileSha(client,"attachments",file.id,file.path,hashes),details:{cardTrashEntryId:entry.id,trigger,reason,deletedAt:entry.deleted_at,expiresAt:entry.expires_at}});
 }
 const trashed=(await client.query("select id,context,deleted_at,expires_at from trash_entries where kind='attachment' and state='trashed' and context->>'cardId'=$1 order by id",[String(entry.entity_id)])).rows;
 for(const row of trashed){
  const context=attachmentTrashContext(row.context),file=context.attachment;
  await logFileEvent(client,{...cardFileFields({...file,cardId:context.cardId}),action:"purge",actor,boardId:context.boardId,folderName:null,cardLabel:context.cardTitle,cardNumber:context.cardNumber,
   sha256:await knownFileSha(client,"attachments",file.id,file.path,hashes),details:{trashEntryId:row.id,cardTrashEntryId:entry.id,trigger,reason,deletedAt:row.deleted_at,expiresAt:row.expires_at}});
 }
}
/** No file IO occurs while rows are locked. Pending cleanup survives a restart. */
export async function purgeTrashEntry(user:User|null,id:number,confirmation:unknown,now=new Date(),boardId?:number,expectedKind?:"card"|"attachment"){
 if(!isDbId(id)||(boardId!==undefined&&!isDbId(boardId)))throw new TrashError("Ungültiger Eintrag.");
 if(user&&(typeof confirmation!=="string"||confirmation.trim()!=="ENDGÜLTIG"))throw new TrashError("Bitte ENDGÜLTIG genau so eingeben.");
 // Prüfsummen für das Dateiprotokoll VOR dem Sperren ermitteln (keine Datei-IO unter Zeilensperren).
 const candidate=(await pool.query<Pick<TrashRow,"kind"|"entity_id"|"context">>("select kind,entity_id,context from trash_entries where id=$1",[id])).rows[0];
 // Board-Papierkorb: eigenes Board und Zugehörigkeit des Eintrags prüfen, BEVOR Dateien
 // gelesen werden; fehlende und fremde Einträge erhalten dieselbe Meldung.
 const boardEntry=(row:Pick<TrashRow,"kind"|"context">|undefined)=>!!row&&(row.kind==="attachment"||row.kind==="card")&&(expectedKind===undefined||row.kind===expectedKind)&&trashEntryBoardId(row.context)===boardId;
 if(boardId!==undefined){
  const board=user?await getBoardById(boardId):undefined;
  if(user&&(!board||!await canAccessBoard(user,board,"write")))throw new TrashError("Kein Schreibzugriff auf dieses Board.");
  if(!boardEntry(candidate))throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  // Dateien ausgeblendeter Felder oder inzwischen übertragener Karten weder lesen (Prüfsumme) noch als vorhanden verraten.
  const file=(candidate?.context as {cardId?:unknown;attachment?:{kind?:unknown;uploadPurpose?:unknown}}|undefined)?.attachment;
  const candidateCardId=(candidate?.context as {cardId?:unknown}|undefined)?.cardId;
  if(user&&board&&candidate?.kind==="attachment"){
   if(typeof file?.kind!=="string"||!isCardAttachmentVisible({kind:file.kind,uploadPurpose:typeof file.uploadPurpose==="string"?file.uploadPurpose:null},await getVisibleFieldKeys(board.id)))throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
   if(typeof candidateCardId==="number"&&Number.isSafeInteger(candidateCardId)){
    const cardRow=(await pool.query<{board_id:number}>("select board_id from cards where id=$1",[candidateCardId])).rows[0];
    if(cardRow&&Number(cardRow.board_id)!==board.id)throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
   }
  }
 }
 const candidateFile=(candidate?.context as {attachment?:{id?:unknown;path?:unknown}}|undefined)?.attachment;
 const hashes:FileHashes=candidate?.kind==="attachment"&&typeof candidateFile?.path==="string"&&Number.isSafeInteger(candidateFile.id)?await prehashStoredFiles([{fileTable:"attachments",fileId:candidateFile.id as number,path:candidateFile.path}]):candidate?.kind==="card"?await prehashCardFiles([candidate.entity_id]):new Map();
 const client=await pool.connect();let paths:string[]=[];
 try{
  await client.query("BEGIN");if(user)await liveUser(client,user,boardId===undefined);
  const entry=(await client.query<TrashRow>("select * from trash_entries where id=$1 for update",[id])).rows[0];
  if(boardId!==undefined&&!boardEntry(entry))throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  if(!entry||!["trashed","purging"].includes(entry.state))throw new TrashError("Dieser Eintrag liegt nicht mehr im Papierkorb.");
  if(expectedKind!==undefined&&entry.kind!==expectedKind)throw new TrashError("Dieser Eintrag gehört nicht zu diesem Papierkorbbereich.");
  if(boardId!==undefined&&!["attachment","card"].includes(entry.kind))throw new TrashError("Dieser Eintrag gehört nicht zum Board-Papierkorb.");
  if(user&&entry.kind==="attachment")await authorizeAttachmentTrash(client,user,entry.context,boardId);
  if(user&&entry.kind==="card")await authorizeCardTrash(client,user,entry.context,boardId);
  if(!user&&entry.state==="trashed"&&new Date(entry.expires_at)>now)throw new TrashError("Die Aufbewahrungsfrist ist noch nicht abgelaufen.");
  if(entry.state==="purging")paths=entry.cleanup_paths;
  else {
   const {scope,paths:storedPaths}=await purgeSnapshot(client,entry);paths=storedPaths;
   await client.query("update trash_entries set context=context||jsonb_build_object('purgeScope',$1::jsonb) where id=$2",[JSON.stringify(scope),id]);
   await client.query("select set_config('orlina.trash_purge',$1,true)",[String(id)]);
   if(scope.boards?.length)for(const routing of ["locations","feedback_areas"])await client.query(`update ${routing} set target_board_id=null,target_status_id=null where target_board_id=any($1) and deleted_at is not null`,[scope.boards]);
   // Dateiprotokoll: Eine einzelne Karte endgültig zu löschen beendet ihr Protokoll
   // NICHT (card_id wird NULL, die Zeilen bleiben für das Board lesbar); jede ihrer
   // Dateien erhält eine „purge"-Zeile. Nur das endgültige Löschen eines ganzen
   // Boards bzw. Inventars (Admin/Eigentümer) entfernt die zugehörigen Zeilen.
   if(entry.kind==="card")await logCardPurge(client,entry,user,hashes);
   if(scope.boards?.length||entry.kind==="inventory")await client.query("delete from file_audit_log where card_id=any($1) or (card_id is null and item_id is null and inventory_board_id is null and board_id=any($2)) or item_id=any($3) or inventory_board_id=$4",[scope.cards??[],scope.boards??[],scope.inventory_items??[],entry.kind==="inventory"?entry.entity_id:null]);
   // Bestätigungs-/Statusaufträge enthalten Status-Links und Kontaktdaten: mit der Karte bzw. dem Vorgang verwerfen.
   if(scope.cards?.length)await client.query("delete from email_outbox where (kind in ('application','feedback') and payload->>'statusLink' in (select token from cards where id=any($1))) or (kind='status' and payload->>'cardId'=any($2))",[scope.cards,scope.cards.map(String)]);
   if(scope.inventory_items?.length)await client.query("delete from email_outbox where kind='inventory' and payload->>'statusLink' in (select token from inventory_loans where item_id=any($1) and token is not null)",[scope.inventory_items]);
   if(scope.cards?.length){
    await client.query("delete from card_budget_plan_corrections where card_id=any($1)",[scope.cards]);
    await client.query("delete from cards where id=any($1)",[scope.cards]);
   }
   if(entry.kind==="inventory"&&scope.boards?.length)await client.query("delete from boards where id=any($1)",[scope.boards]);
   if(entry.kind==="cashbook"){
    await client.query("delete from cashbook_activity where cashbook_id=$1",[entry.entity_id]);
    for(const entryId of [...(scope.cashbook_entries??[])].sort((a,b)=>b-a))await client.query("delete from cashbook_entries where id=$1",[entryId]);
    await client.query("delete from cashbook_access where cashbook_id=$1",[entry.entity_id]);
   }
   if(entry.kind==="meeting_area"&&scope.meetings?.length)await client.query("delete from meetings where id=any($1)",[scope.meetings]);
   if(entry.kind==="group")await client.query("delete from cashbook_access where group_id=$1",[entry.entity_id]);
   if(entry.kind==="attachment"){
    const context=attachmentTrashContext(entry.context);
    const file=context.attachment;
    // Lesbarer Verlauf nur an einer aktiven Karte; das Dateiprotokoll hält jede endgültige Löschung fest (auch den Tageslauf).
    await client.query("insert into card_activity(card_id,user_id,type,detail) select id,$2,'attachment_purged',$3 from cards where id=$1 and board_id=$4 and deleted_at is null and exists(select 1 from boards where id=$4 and deleted_at is null and closed_at is null)",[context.cardId,user?.id??null,`Endgültig aus dem Papierkorb gelöscht: ${describeCardFile(file)}${user?"":" (Aufbewahrungsfrist abgelaufen)"}`,context.boardId]);
    await logFileEvent(client,{...cardFileFields({...file,cardId:context.cardId}),action:"purge",actor:user?userActor(user.id):SYSTEM_ACTOR,boardId:context.boardId,folderName:null,
     cardLabel:context.cardTitle,cardNumber:context.cardNumber,
     sha256:await knownFileSha(client,"attachments",file.id,file.path,hashes),details:{trashEntryId:entry.id,trigger:user?"manual":"expiry",deletedAt:entry.deleted_at,expiresAt:entry.expires_at}});
   }else if(entry.kind!=="card"){
    const result=await client.query(`delete from ${kindInfo(entry.kind).table} where id=$1 and deleted_at is not null`,[entry.entity_id]);
    if(!result.rowCount)throw new TrashError("Die ursprünglichen Daten sind nicht mehr vorhanden.");
   }
   if(scope.cards?.length||scope.boards?.length)await client.query("update trash_entries set state='purged',finished_at=now(),label='',context='{}',cleanup_paths='[]',last_error=null,finished_by=$2 where kind='attachment' and ((context->>'cardId')=any($1) or (context->>'boardId')=any($3)) and state in ('trashed','purging')",[(scope.cards??[]).map(String),user?.id??null,(scope.boards??[]).map(String)]);
   for(const [kind,table] of [["board","boards"],["card","cards"],["meeting","meetings"],["topic","meeting_topics"],["resolution","resolutions"]])if(scope[table]?.length)await client.query("update trash_entries set state='purged',finished_at=now(),label='',context='{}',last_error=null,finished_by=$4 where kind=$1 and entity_id=any($2) and id<>$3 and state='trashed'",[kind,scope[table],id,user?.id??null]);
   await client.query("update trash_entries set state='purging',cleanup_paths=$1,last_error=null,finished_by=$3 where id=$2",[JSON.stringify(paths),id,user?.id??null]);
  }
  await client.query("COMMIT");
 }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
 try{
  for(const path of paths){if(await fileStillReferenced(path))continue;try{await unlink(absPath(path));}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}}
  await pool.query("update trash_entries set state='purged',finished_at=now(),cleanup_paths='[]',context='{}',label='',last_error=null where id=$1 and state='purging'",[id]);
 }catch(error){await pool.query("update trash_entries set last_error=$1 where id=$2 and state='purging'",["Die Daten sind endgültig gelöscht; die lokale Dateibereinigung wird erneut versucht.",id]);throw error;}
}
export async function sweepTrash(now=new Date()){
 const rows=(await pool.query("select id from trash_entries where (state='trashed' and expires_at<=$1) or state='purging' order by expires_at,id",[now])).rows;
 let purged=0;
 for(const row of rows){try{await purgeTrashEntry(null,row.id,undefined,now);purged++;}catch(error){console.error(`[trash] Cleanup #${row.id} failed`,error instanceof Error?error.name:"Error");await pool.query("update trash_entries set last_error=$1 where id=$2 and state='trashed'",["Endgültige Löschung derzeit nicht möglich. Bitte verknüpfte Ressourcen prüfen oder die Löschung erneut versuchen.",row.id]);}}
 return purged;
}
export async function runDailyTrashCleanup(now=new Date()){
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Berlin",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now).map(part=>[part.type,part.value]));
 const date=`${parts.year}-${parts.month}-${parts.day}`;if(Number(parts.hour)<3)return false;
 const previous=(await pool.query("select last_date from maintenance_runs where name='trash'")).rows[0];if(previous?.last_date===date)return false;
 await sweepTrash(now);
 await pool.query("insert into maintenance_runs(name,last_date) values ('trash',$1) on conflict(name) do update set last_date=excluded.last_date",[date]);return true;
}
const globals=globalThis as unknown as {__trashScheduler?:boolean};
export function startTrashScheduler(){if(globals.__trashScheduler)return;globals.__trashScheduler=true;let running=false;const tick=async()=>{if(running)return;running=true;try{await runDailyTrashCleanup();}catch(error){console.error("[trash] Daily cleanup failed",error instanceof Error?error.name:"Error");}finally{running=false;}};setTimeout(()=>void tick(),30000);setInterval(()=>void tick(),60000);}
