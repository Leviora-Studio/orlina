// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {eq,sql} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createBoardFromTemplate} from "../lib/boards";
import {moveToTrash} from "../lib/trash";
import {APPLICATION_BOARD_CARD_FIELD_KEYS} from "../lib/constants";
import {convertLegacyBoard,listConvertibleBoards} from "../lib/board-conversion";
import {assignBoardToYear,closeApplicationBoard,createFiscalYear,transferCards} from "../lib/fiscal-years";
after(()=>pool.end());

/** Drizzle wraps database errors; the trigger message is in `cause`. */
const rejectsDb=(promise:Promise<unknown>,pattern:RegExp)=>assert.rejects(promise,(error:unknown)=>{const e=error as {message?:string;cause?:{message?:string}};return pattern.test(`${e.message} ${e.cause?.message??""}`);});
const FIXED=/werden beim Erstellen festgelegt/;
const board=async(id:number)=>(await db.select().from(s.boards).where(eq(s.boards.id,id)))[0];
const listed=async(id:number)=>(await listConvertibleBoards()).some(row=>row.id===id);
/** Raw type change, optionally with the transaction-local exception for `scope`. */
const rawChange=(id:number,set:ReturnType<typeof sql>,scope?:number)=>db.transaction(async tx=>{
 if(scope!=null)await tx.execute(sql`select set_config('orlina.board_convert', ${String(scope)}, true)`);
 await tx.execute(sql`update boards set ${set} where id=${id}`);
});

test("legacy boards convert exactly once into application boards and can then complete a fiscal year",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID(),Y=3000+Math.floor(Math.random()*5000);
 const [admin,member]=await db.insert(s.users).values([{username:`convert-admin-${suffix}`,role:"admin" as const},{username:`convert-member-${suffix}`,role:"user" as const}]).returning();
 // Boards from before migration 0101 have no fixed attachment configuration.
 const legacyBoard=async(name:string)=>(await db.insert(s.boards).values({name:`${name} ${suffix}`,ownerId:member.id,legacyFinanceFields:true}).returning())[0].id;
 const id=await legacyBoard("Finanzen"),untouched=await legacyBoard("Aufgaben"),trashed=await legacyBoard("Alt");
 const [open,paid,rejected,withdrawn,expired]=await db.insert(s.boardStatuses).values(["Eingegangen","Bezahlt","Abgelehnt","Zurückgezogen","Verfallen"].map((name,position)=>({boardId:id,name,position}))).returning();
 await db.insert(s.boardCardFields).values([{boardId:id,fieldKey:"applicant",visible:false,position:3},{boardId:id,fieldKey:"actual_amount",visible:true,position:4}]);
 await db.insert(s.boardAccess).values({boardId:id,userId:admin.id,accessLevel:"read"});
 const [done,pending]=await db.insert(s.cards).values([{boardId:id,statusId:paid.id,title:"Bezahlt",applicant:"A",token:randomUUID(),number:"1_26",actualAmount:9000},{boardId:id,statusId:open.id,title:"Offen",applicant:"B",token:randomUUID(),number:"2_26",approvedAmount:5000}]).returning();
 await db.insert(s.attachments).values({cardId:pending.id,kind:"finance_request",filename:"antrag.pdf",path:`synthetic/${suffix}.pdf`,mime:"application/pdf",size:1});

 // Rights, typed word and eligibility.
 assert.equal(await listed(id),true);
 await assert.rejects(convertLegacyBoard(member,id,"UMWANDELN"),/Administrationskonten/);
 for(const word of [undefined,"","umwandeln","LÖSCHEN"])await assert.rejects(convertLegacyBoard(admin,id,word),/UMWANDELN/);
 await assert.rejects(convertLegacyBoard(admin,Number.NaN,"UMWANDELN"),/Ungültiges Board/);
 const modern=await createBoardFromTemplate(admin.id,`Neu ${suffix}`,null,null);
 assert.equal(await listed(modern),false);
 await assert.rejects(convertLegacyBoard(admin,modern,"UMWANDELN"),/vor den Boardtypen/);
 const [inventory]=await db.insert(s.inventoryBoards).values({name:`Inventar ${suffix}`,ownerId:admin.id}).returning();
 const [loanBoard]=await db.insert(s.boards).values({name:`Leihe ${suffix}`,ownerId:admin.id,inventoryBoardId:inventory.id,legacyFinanceFields:true}).returning();
 assert.equal(await listed(loanBoard.id),false);
 await assert.rejects(convertLegacyBoard(admin,loanBoard.id,"UMWANDELN"),/Leihvorgangsboards/);
 await moveToTrash(admin,"board",trashed,"LÖSCHEN",{boardName:(await board(trashed)).name});
 assert.equal(await listed(trashed),false);
 await assert.rejects(convertLegacyBoard(admin,trashed,"UMWANDELN"),/nicht verfügbar/);

 // The database keeps the type fixed outside the action and limits the exception.
 await rejectsDb(rawChange(id,sql`is_application_board=true`),FIXED);
 await rejectsDb(rawChange(id,sql`is_application_board=true`,untouched),FIXED);
 await rejectsDb(rawChange(id,sql`is_application_board=true, attachment_fields='[]'::jsonb`,id),FIXED);
 await rejectsDb(rawChange(modern,sql`is_application_board=true`,modern),FIXED);
 await rejectsDb(rawChange(loanBoard.id,sql`is_application_board=true`,loanBoard.id),FIXED);
 assert.equal((await board(id)).isApplicationBoard,false,"rejected attempts change nothing");

 // Without conversion the board stays outside fiscal years.
 const y1=await createFiscalYear(admin,Y),y2=await createFiscalYear(admin,Y+1);
 await assert.rejects(assignBoardToYear(admin,id,y1),/Nur Antragsboards/);

 const cardsBefore=await db.select().from(s.cards).where(eq(s.cards.boardId,id)).orderBy(s.cards.id);
 const before=await board(id);
 await convertLegacyBoard(admin,id,"UMWANDELN");
 assert.deepEqual(await board(id),{...before,isApplicationBoard:true},"only the type changes");
 assert.deepEqual(await db.select().from(s.cards).where(eq(s.cards.boardId,id)).orderBy(s.cards.id),cardsBefore);
 assert.equal((await db.select().from(s.boardAccess).where(eq(s.boardAccess.boardId,id))).length,1);
 const fields=await db.select().from(s.boardCardFields).where(eq(s.boardCardFields.boardId,id));
 for(const key of APPLICATION_BOARD_CARD_FIELD_KEYS)assert.equal(fields.find(row=>row.fieldKey===key)?.visible,true,key);
 assert.equal(fields.find(row=>row.fieldKey==="applicant")?.position,3,"existing order stays");
 assert.equal(fields.find(row=>row.fieldKey==="actual_amount")?.visible,true,"legacy amounts stay visible");
 assert.equal((await board(untouched)).isApplicationBoard,false);

 // Once and never back.
 assert.equal(await listed(id),false);
 await assert.rejects(convertLegacyBoard(admin,id,"UMWANDELN"),/bereits ein Antragsboard/);
 await rejectsDb(rawChange(id,sql`is_application_board=false`,id),FIXED);

 // Assign, carry over open cards, then close the old year's board.
 await assignBoardToYear(admin,id,y1);
 const targetId=await createBoardFromTemplate(admin.id,`Folgejahr ${suffix}`,null,null,{attachmentFields:["receipts"],fiscalYearId:y2});
 const [inbox]=await db.insert(s.boardStatuses).values({boardId:targetId,name:"Eingegangen",position:0}).returning();
 await transferCards(admin,[pending.id],targetId,inbox.id);
 const [moved]=await db.select().from(s.cards).where(eq(s.cards.id,pending.id));
 assert.deepEqual([moved.boardId,moved.number,moved.token,moved.approvedAmount],[targetId,"2_26",pending.token,5000]);
 assert.equal((await db.select().from(s.attachments).where(eq(s.attachments.cardId,pending.id))).length,1);
 await assert.rejects(closeApplicationBoard(admin,id,"SPERREN"),"mandatory columns are still missing");
 await db.update(s.boardStatuses).set({isLockColumn:true}).where(eq(s.boardStatuses.id,rejected.id));
 await db.update(s.boardStatuses).set({isReceiptTrigger:true}).where(eq(s.boardStatuses.id,open.id));
 await db.update(s.boards).set({completedStatusId:paid.id,rejectedStatusId:rejected.id,withdrawnStatusId:withdrawn.id,expiredStatusId:expired.id,receiptToStatusId:paid.id}).where(eq(s.boards.id,id));
 await closeApplicationBoard(admin,id,"SPERREN");
 assert.ok((await board(id)).closedAt);
 await rejectsDb(db.update(s.cards).set({title:"Geändert"}).where(eq(s.cards.id,done.id)),/gesperrt/);
});
