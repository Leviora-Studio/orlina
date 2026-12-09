// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {and,eq,sql} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createBoardFromTemplate} from "../lib/boards";
import {createCashbook} from "../lib/cashbook/service";
import {cashbookPermission} from "../lib/cashbook/access";
import {canAccessBoard,canEditBoard,getAccessibleBoards} from "../lib/authz";
import {canAccessFinanceBoard} from "../lib/finance";
import {loadFinanceData} from "../lib/finance-data";
import {cardPlanYear} from "../lib/finance-accounts";
import {bookedFinalStatusError} from "../lib/card-final-status";
import {moveToTrash} from "../lib/trash";
import {
 addYearAccount,archiveFiscalYear,closeApplicationBoard,closeCashbook,closeFinanceBoard,createFiscalYear,
 grantArchiveAccess,isArchiveReader,moveCashbookEntries,movableEntries,transferCards,
} from "../lib/fiscal-years";
after(()=>pool.end());

/** Drizzle wraps database errors ("Failed query"); the trigger message is in `cause`. */
async function rejectsDb(promise:Promise<unknown>,pattern:RegExp){await assert.rejects(promise,(error:unknown)=>{const e=error as {message?:string;cause?:{message?:string}};return pattern.test(`${e.message} ${e.cause?.message??""}`);});}
/** Synthetic entries queue voucher jobs; mark those of one cashbook as rendered. */
const completeDocuments=(cashbookId:number)=>db.execute(sql`update cashbook_document_jobs set completed_revision = revision where entry_id in (select id from cashbook_entries where cashbook_id = ${cashbookId})`);
const payment={business:false,receiptIds:[],holder:"Synthetic",iban:"DE89370400440532013000",bank:"Bank",purpose:"",place:"",date:""};

test("fiscal years: setup, carry-over, ordered closing, complete locks and read-only archive",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID();
 // Years are globally unique; use a fresh pair per run.
 const Y=3000+Math.floor(Math.random()*5000),N=Y+1,P=Y-1;
 const [admin,member,reader,outsider]=await db.insert(s.users).values(["admin","member","reader","outsider"].map(key=>({username:`years-${key}-${suffix}`,role:key==="admin"?"admin" as const:"user" as const}))).returning();
 const [site,other]=await db.insert(s.accounts).values([{name:`Standort ${suffix}`},{name:`Bestand ${suffix}`}]).returning();

 await assert.rejects(createFiscalYear(member,Y),/Administrationskonten/);
 const y26=await createFiscalYear(admin,Y);
 await assert.rejects(createFiscalYear(admin,Y),/gibt es bereits/);
 const y27=await createFiscalYear(admin,N);
 await addYearAccount(admin,y26,site.id);
 await addYearAccount(admin,y27,site.id);
 await assert.rejects(addYearAccount(admin,y26,site.id),/bereits zum Haushaltsjahr/);
 const book=async(year:number,accountId:number)=>(await db.select().from(s.cashbooks).where(and(eq(s.cashbooks.accountId,accountId),eq(s.cashbooks.year,year))))[0];
 const finance=async(year:number,accountId:number)=>(await db.select().from(s.financeBoards).where(and(eq(s.financeBoards.accountId,accountId),eq(s.financeBoards.year,year))))[0];
 const [book26,book27,fb26,fb27]=[await book(Y,site.id),await book(N,site.id),await finance(Y,site.id),await finance(N,site.id)];
 assert.ok(book26&&book27&&fb26&&fb27,"each account and year gets one cashbook and one finance overview");
 assert.equal(fb26.legacySources,false);
 await db.insert(s.financePlanItems).values([{financeBoardId:fb26.id,kind:"expense",haushaltstitel:"1200",title:"Material",plannedAmount:100000,position:0},{financeBoardId:fb27.id,kind:"expense",haushaltstitel:"1300",title:"Neu",plannedAmount:100000,position:0}]);

 // Existing data (Bestand) can be assigned: a cashbook without account, even with postings, and a legacy finance overview.
 const legacyBookId=await createCashbook(admin,"Altes Kassenbuch",Y);
 await db.insert(s.cashbookEntries).values({cashbookId:legacyBookId,creatorId:admin.id,role:"speaker",state:"posted",authorizedAt:new Date(),bookingDate:`${Y}-02-01`,data:{...payment,cardId:null,number:"G-1",budgetTitle:"9000",amount:100}});
 const [legacyFinance]=await db.insert(s.financeBoards).values({name:"Alte Übersicht",ownerId:admin.id}).returning();
 await addYearAccount(admin,y26,other.id,{cashbookId:legacyBookId,financeBoardId:legacyFinance.id});
 assert.equal((await book(Y,other.id)).id,legacyBookId);
 const assigned=await finance(Y,other.id);assert.equal(assigned.id,legacyFinance.id);assert.equal(assigned.legacySources,true,"legacy calculation stays");

 // Application boards belong to a year; plans count in that year.
 const board26=await createBoardFromTemplate(admin.id,"Anträge Y",null,null,{attachmentFields:["receipts"],fiscalYearId:y26});
 const board27=await createBoardFromTemplate(admin.id,"Anträge N",null,null,{attachmentFields:["receipts"],fiscalYearId:y27});
 const [open,paid,expired,rejected,open27,withdrawn,receiptsIn]=await db.insert(s.boardStatuses).values([{boardId:board26,name:"Offen",position:0,isReceiptTrigger:true},{boardId:board26,name:"Bezahlt",position:1},{boardId:board26,name:"Verfallen",position:2},{boardId:board26,name:"Abgelehnt",position:3,isLockColumn:true},{boardId:board27,name:"Eingang",position:0},{boardId:board26,name:"Zurückgezogen",position:4},{boardId:board26,name:"Quittungen",position:5}]).returning();
 // Pflichtspalten (Antragsportal Phase 1) sind Voraussetzung für den Jahresabschluss.
 await db.update(s.boards).set({completedStatusId:paid.id,expiredStatusId:expired.id,rejectedStatusId:rejected.id,withdrawnStatusId:withdrawn.id,receiptToStatusId:receiptsIn.id}).where(eq(s.boards.id,board26));
 await db.insert(s.boardAccess).values({boardId:board26,userId:member.id,accessLevel:"write"});
 const card=(number:string,statusId:number)=>({boardId:board26,statusId,title:number,applicant:"Synthetic",token:randomUUID(),number,createdAt:new Date(`${P}-12-20T10:00Z`)});
 const [done,carry,refused,booked]=await db.insert(s.cards).values([card("A-1",open.id),card("A-2",open.id),card("A-3",open.id),card("A-4",open.id)]).returning();
 await db.insert(s.cardBudgetPlans).values([
  {cardId:done.id,allocations:[{amount:10000,budgetTitle:"1200",accountId:site.id}]},
  {cardId:carry.id,allocations:[{amount:5000,budgetTitle:"1200",accountId:site.id}]},
  {cardId:refused.id,allocations:[{amount:7000,budgetTitle:"1200",accountId:site.id}]},
  {cardId:booked.id,allocations:[{amount:3000,budgetTitle:"1200",accountId:site.id}]},
 ]);
 assert.equal(await cardPlanYear(done.id),Y,"the board's year wins over the creation year 2025");
 const posted=(cashbookId:number,cardId:number|null,number:string,budgetTitle:string,amount:number,bookingDate:string|null)=>({cashbookId,creatorId:admin.id,role:"speaker" as const,state:"posted" as const,authorizedAt:new Date(),bookingDate,data:{...payment,cardId,number,budgetTitle,amount}});
 await db.insert(s.cashbookEntries).values([posted(book26.id,done.id,"A-1","1200",10000,`${Y}-05-02`),posted(book26.id,carry.id,"A-2","1200",2000,null),posted(book26.id,booked.id,"A-4","1200",3000,`${Y}-06-01`)]);

 // Booked cards cannot be moved to expired/rejected; rejected plans do not count live.
 const boardRow=(await db.select().from(s.boards).where(eq(s.boards.id,board26)))[0];
 assert.match(String(await bookedFinalStatusError(booked.id,boardRow,expired.id)),/Buchungen im Kassenbuch/);
 await rejectsDb(db.update(s.cards).set({statusId:rejected.id}).where(eq(s.cards.id,booked.id)),/Buchungen im Kassenbuch/);
 await db.update(s.cards).set({statusId:rejected.id}).where(eq(s.cards.id,refused.id));
 const live=await loadFinanceData(fb26);
 assert.equal(live.live.rows[0].spent,10000+2000+3000+3000,"open A-2 counts its remaining plan, rejected A-3 nothing");

 // Ordered closing: cashbook needs closed boards; board needs only final columns.
 await assert.rejects(closeCashbook(admin,book26.id,"SPERREN"),/Antragsboards des Jahres sperren/);
 await assert.rejects(closeApplicationBoard(admin,board26,"sperren"),/SPERREN/);
 await assert.rejects(closeApplicationBoard(member,board26,"SPERREN"),/Administrationskonten/);
 await assert.rejects(closeApplicationBoard(admin,board26,"SPERREN"),/stehen nicht in/);
 await db.update(s.cards).set({statusId:paid.id}).where(eq(s.cards.id,done.id));
 await db.update(s.cards).set({statusId:paid.id}).where(eq(s.cards.id,booked.id));
 // Carry-over of the open card to N keeps id, number and plan; its plan then counts in N.
 const hints=await transferCards(admin,[carry.id],board27,open27.id);
 assert.deepEqual(hints,[]);
 const moved=(await db.select().from(s.cards).where(eq(s.cards.id,carry.id)))[0];
 assert.equal(moved.boardId,board27);assert.equal(moved.number,"A-2");assert.equal(await cardPlanYear(carry.id),N);
 await closeApplicationBoard(admin,board26,"SPERREN");

 // A closed board is completely locked, also for admins and raw SQL.
 await rejectsDb(db.update(s.cards).set({title:"x"}).where(eq(s.cards.id,done.id)),/gesperrt/);
 await rejectsDb(db.insert(s.cards).values(card("A-9",open.id)),/gesperrt/);
 await rejectsDb(db.update(s.boards).set({name:"x"}).where(eq(s.boards.id,board26)),/gesperrt/);
 await rejectsDb(db.insert(s.cardComments).values({cardId:done.id,userId:admin.id,body:"x"}),/gesperrt/);
 await assert.rejects(moveToTrash(admin,"card",done.id,"LÖSCHEN"),/nicht gelöscht werden/);
 assert.equal(await canEditBoard(admin,(await db.select().from(s.boards).where(eq(s.boards.id,board26)))[0]),false);

 // Undated postings block closing; they move unchanged into N (title 1200 is missing there).
 await completeDocuments(book26.id);
 await assert.rejects(closeCashbook(admin,book26.id,"SPERREN"),/keinen Buchungstag/);
 const candidates=await movableEntries(book26.id,book27.id);
 assert.equal(candidates.length,1);assert.equal(candidates[0].titleMissing,true);
 const before=(await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id,candidates[0].id)))[0];
 const warnings=await moveCashbookEntries(admin,[before.id],book27.id);
 assert.match(warnings[0],/1200.*fehlt/);
 const after=(await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id,before.id)))[0];
 assert.equal(after.cashbookId,book27.id);assert.equal(after.bookingNumber,before.bookingNumber);assert.deepEqual(after.data,before.data);
 assert.ok((await db.select().from(s.cashbookActivity).where(eq(s.cashbookActivity.entryId,before.id))).every(row=>row.cashbookId===book27.id),"history moves along");
 await completeDocuments(book26.id);
 await closeCashbook(admin,book26.id,"SPERREN");
 await rejectsDb(db.insert(s.cashbookEntries).values(posted(book26.id,null,"G-9","1200",1,`${Y}-07-01`)),/gesperrt/);
 await assert.rejects(moveToTrash(admin,"cashbook",book26.id,"LÖSCHEN",{cashbookName:book26.name}),/nicht gelöscht werden/);

 // Finance overview: all cashbooks of the year closed and live equal to actual.
 await assert.rejects(closeFinanceBoard(admin,fb26.id,"SPERREN"),/Kassenbücher des Jahres sperren/);
 await completeDocuments(legacyBookId);
 await closeCashbook(admin,legacyBookId,"SPERREN");
 const check=await loadFinanceData(fb26);assert.equal(check.live.rows[0].spent,check.actual.rows[0].spent);
 await closeFinanceBoard(admin,fb26.id,"SPERREN");
 await rejectsDb(db.insert(s.financePlanItems).values({financeBoardId:fb26.id,kind:"expense",haushaltstitel:"1",title:"x",position:9}),/gesperrt/);
 await assert.rejects(archiveFiscalYear(admin,y26,"ARCHIVIEREN"),/Noch offen: Finanzübersicht „Alte Übersicht“/);
 await closeFinanceBoard(admin,legacyFinance.id,"SPERREN");

 // Archive: only archive readers (and admins) can read; former members cannot.
 await grantArchiveAccess(admin,"user",reader.id);
 const fbRow=(await db.select().from(s.financeBoards).where(eq(s.financeBoards.id,fb26.id)))[0];
 assert.equal(await canAccessBoard(member,(await db.select().from(s.boards).where(eq(s.boards.id,board26)))[0]),true,"closed but not archived: existing grants read");
 await archiveFiscalYear(admin,y26,"ARCHIVIEREN");
 const archivedBoard=(await db.select().from(s.boards).where(eq(s.boards.id,board26)))[0];
 assert.equal(await isArchiveReader(reader),true);assert.equal(await isArchiveReader(outsider),false);
 assert.equal(await canAccessBoard(reader,archivedBoard),true);
 assert.equal(await canAccessBoard(reader,archivedBoard,"write"),false);
 assert.equal(await canAccessBoard(member,archivedBoard),false,"former board grants no longer apply");
 assert.equal((await getAccessibleBoards(admin)).some(row=>row.id===board26),false,"archived boards leave the normal lists");
 assert.equal(await cashbookPermission(reader,(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book26.id)))[0]),"read");
 assert.equal(await cashbookPermission(outsider,(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book26.id)))[0]),null);
 assert.equal(await canAccessFinanceBoard(reader,fbRow),true);assert.equal(await canAccessFinanceBoard(reader,fbRow,"write"),false);
 await rejectsDb(db.update(s.fiscalYears).set({year:Y+3}).where(eq(s.fiscalYears.id,y26)),/archiviert/);
 await assert.rejects(addYearAccount(admin,y26,(await db.insert(s.accounts).values({name:`Spät ${suffix}`}).returning())[0].id),/archiviert/);
});
