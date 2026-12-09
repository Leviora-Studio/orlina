// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {and,eq} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createBoardFromTemplate} from "../lib/boards";
import {createCashbook} from "../lib/cashbook/service";
import {cashbookPermission} from "../lib/cashbook/access";
import {canManageBoard} from "../lib/authz";
import {changeOwnership} from "../lib/board-ownership";
import {moveToTrash} from "../lib/trash";
import {systemUserId} from "../lib/system-user";
import {resolveSessionUser} from "../lib/auth";
import {addYearAccount,assignBoardToYear,createFiscalYear,deleteFiscalYear,fiscalYearDeletionBlockers} from "../lib/fiscal-years";
after(()=>pool.end());

test("year resources belong to the system and are only deleted with an empty account or year",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID(),Y=3000+Math.floor(Math.random()*5000);
 const [admin,other]=await db.insert(s.users).values([{username:`system-admin-${suffix}`,role:"admin" as const},{username:`system-other-${suffix}`,role:"admin" as const}]).returning();
 const [account]=await db.insert(s.accounts).values({name:`System ${suffix}`}).returning();
 const systemId=await systemUserId();
 const [system]=await db.select().from(s.users).where(eq(s.users.id,systemId));
 assert.equal(system.isSystem,true);assert.equal(system.isActive,false);
 assert.equal(await resolveSessionUser({userId:systemId,sessionVersion:system.sessionVersion} as never),null,"the system account never signs in");

 const yearId=await createFiscalYear(admin,Y);
 await addYearAccount(admin,yearId,account.id);
 const boardId=await createBoardFromTemplate(admin.id,`Board ${suffix}`,null,null,{attachmentFields:["receipts"],fiscalYearId:yearId});
 const legacyBoardId=await createBoardFromTemplate(admin.id,`Bestand ${suffix}`,null,null,{attachmentFields:["receipts"]});
 await db.insert(s.boardOwners).values({boardId:legacyBoardId,userId:other.id});
 await assignBoardToYear(admin,legacyBoardId,yearId);
 const [book]=await db.select().from(s.cashbooks).where(and(eq(s.cashbooks.accountId,account.id),eq(s.cashbooks.year,Y)));
 const [fb]=await db.select().from(s.financeBoards).where(and(eq(s.financeBoards.accountId,account.id),eq(s.financeBoards.year,Y)));
 const [board]=await db.select().from(s.boards).where(eq(s.boards.id,boardId));
 const [legacy]=await db.select().from(s.boards).where(eq(s.boards.id,legacyBoardId));
 for(const row of [book,fb,board,legacy])assert.equal(row.ownerId,systemId,"owner is the system, not the admin");
 assert.equal((await db.select().from(s.boardOwners).where(eq(s.boardOwners.boardId,legacyBoardId))).length,0,"former additional owners end");

 // Every admin manages them; nobody can take over ownership or delete them individually.
 assert.equal(await cashbookPermission(other,book),"manage");
 assert.equal(await canManageBoard(other,board),true);
 await assert.rejects(changeOwnership(admin,"board",boardId,other.id,"add","ERNENNEN"),/System/);
 await assert.rejects(changeOwnership(admin,"finance",fb.id,other.id,"add","ERNENNEN"),/System/);
 await assert.rejects(db.update(s.boards).set({ownerId:admin.id}).where(eq(s.boards.id,boardId)),(e:{cause?:{message?:string}})=>/System/.test(e.cause?.message??""));
 await assert.rejects(moveToTrash(admin,"board",boardId,"LÖSCHEN",{boardName:board.name}),/ganzen Jahr/);
 await assert.rejects(moveToTrash(admin,"cashbook",book.id,"LÖSCHEN",{cashbookName:book.name}),/Jahre-Übersicht/);
 await assert.rejects(moveToTrash(admin,"finance",fb.id,"LÖSCHEN",{financeName:fb.name}),/Jahre-Übersicht/);

 // An empty year can be deleted completely; content blocks it.
 const [status]=await db.insert(s.boardStatuses).values({boardId,name:"Eingang",position:0}).returning();
 const [card]=await db.insert(s.cards).values({boardId,statusId:status.id,title:"Karte",applicant:"x",token:randomUUID()}).returning();
 assert.match((await fiscalYearDeletionBlockers(yearId)).join("\n"),/Karten/);
 await assert.rejects(deleteFiscalYear(admin,yearId,"LÖSCHEN"),/Karten/);
 await db.delete(s.cards).where(eq(s.cards.id,card.id));
 await assert.rejects(deleteFiscalYear(admin,yearId,"löschen"),/LÖSCHEN/);
 await deleteFiscalYear(admin,yearId,"LÖSCHEN");
 for(const [table,id] of [[s.boards,boardId],[s.boards,legacyBoardId],[s.cashbooks,book.id],[s.financeBoards,fb.id],[s.fiscalYears,yearId]] as const)assert.equal((await db.select().from(table).where(eq(table.id,id))).length,0);

 // A year with a cashbook entry cannot be deleted.
 const secondYear=await createFiscalYear(admin,Y+1);
 const legacyBook=await createCashbook(admin,"Bestandskasse",Y+1);
 await db.insert(s.cashbookEntries).values({cashbookId:legacyBook,creatorId:admin.id,role:"speaker",data:{cardId:null,business:true,number:"G-1",receiptIds:[],amount:100,budgetTitle:"1",holder:"x",iban:"DE89370400440532013000",bank:"b",purpose:"",place:"",date:""}});
 await addYearAccount(admin,secondYear,account.id,{cashbookId:legacyBook});
 await assert.rejects(deleteFiscalYear(admin,secondYear,"LÖSCHEN"),/Vorgänge/);
});
