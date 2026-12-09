// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {and,eq} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createBoardFromTemplate} from "../lib/boards";
import {moveToTrash} from "../lib/trash";
import {addYearAccount,assignBoardToYear,createFiscalYear,removeYearAccount,removeYearBoard,yearAccountRemovalBlockers,yearBoardRemovalBlockers} from "../lib/fiscal-years";
after(()=>pool.end());

test("an account leaves a fiscal year only while its cashbook and finance overview are still empty",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID(),Y=3000+Math.floor(Math.random()*5000);
 const [admin,member]=await db.insert(s.users).values([{username:`remove-admin-${suffix}`,role:"admin" as const},{username:`remove-member-${suffix}`,role:"user" as const}]).returning();
 const [empty,planned,booked,used]=await db.insert(s.accounts).values(["leer","plan","buchung","board"].map(name=>({name:`${name} ${suffix}`}))).returning();
 const yearId=await createFiscalYear(admin,Y);
 for(const account of [empty,planned,booked,used])await addYearAccount(admin,yearId,account.id);
 const book=async(accountId:number)=>(await db.select().from(s.cashbooks).where(and(eq(s.cashbooks.accountId,accountId),eq(s.cashbooks.year,Y))))[0];
 const finance=async(accountId:number)=>(await db.select().from(s.financeBoards).where(and(eq(s.financeBoards.accountId,accountId),eq(s.financeBoards.year,Y))))[0];
 const member_=async(accountId:number)=>(await db.select().from(s.fiscalYearAccounts).where(and(eq(s.fiscalYearAccounts.fiscalYearId,yearId),eq(s.fiscalYearAccounts.accountId,accountId)))).length;

 // Individually deleting a year cashbook or finance overview is not possible.
 const emptyBook=await book(empty.id),emptyFinance=await finance(empty.id);
 await assert.rejects(moveToTrash(admin,"cashbook",emptyBook.id,"LÖSCHEN",{cashbookName:emptyBook.name}),/Jahre-Übersicht/);
 await assert.rejects(moveToTrash(admin,"finance",emptyFinance.id,"LÖSCHEN",{financeName:emptyFinance.name}),/Jahre-Übersicht/);

 // Empty: removable with the typed word, by admins only; cashbook and overview disappear.
 assert.deepEqual(await yearAccountRemovalBlockers(yearId,empty.id),[]);
 await assert.rejects(removeYearAccount(member,yearId,empty.id,"ENTFERNEN"),/Administrationskonten/);
 await assert.rejects(removeYearAccount(admin,yearId,empty.id,"entfernen"),/ENTFERNEN/);
 await removeYearAccount(admin,yearId,empty.id,"ENTFERNEN");
 assert.equal(await member_(empty.id),0);
 assert.equal(await book(empty.id),undefined);assert.equal(await finance(empty.id),undefined);
 await addYearAccount(admin,yearId,empty.id);
 assert.ok(await book(empty.id),"re-adding creates a fresh cashbook and overview");

 // Anything attached blocks the removal for good.
 await db.insert(s.financePlanItems).values({financeBoardId:(await finance(planned.id)).id,kind:"expense",haushaltstitel:"1200",title:"Material",plannedAmount:1000,position:0});
 await assert.rejects(removeYearAccount(admin,yearId,planned.id,"ENTFERNEN"),/Haushaltsplan/);
 await db.insert(s.cashbookEntries).values({cashbookId:(await book(booked.id)).id,creatorId:admin.id,role:"speaker",data:{cardId:null,business:true,number:"G-1",receiptIds:[],amount:100,budgetTitle:"1200",holder:"x",iban:"DE89370400440532013000",bank:"b",purpose:"",place:"",date:""}});
 await assert.rejects(removeYearAccount(admin,yearId,booked.id,"ENTFERNEN"),/Vorgänge/);
 const boardId=await createBoardFromTemplate(admin.id,`Board ${suffix}`,null,null,{attachmentFields:["receipts"],fiscalYearId:yearId});
 await db.insert(s.boardAccounts).values({boardId,accountId:used.id});
 await assert.rejects(removeYearAccount(admin,yearId,used.id,"ENTFERNEN"),/Antragsboards des Jahres freigegeben/);
 for(const account of [planned,booked,used])assert.equal(await member_(account.id),1,"blocked accounts stay in the year");
 assert.ok(await book(booked.id),"blocked removal deletes nothing");
});

test("a year application board can be deleted only while it is still completely empty",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID(),Y=3000+Math.floor(Math.random()*5000);
 const [admin,member]=await db.insert(s.users).values([{username:`board-remove-admin-${suffix}`,role:"admin" as const},{username:`board-remove-member-${suffix}`,role:"user" as const}]).returning();
 const yearId=await createFiscalYear(admin,Y);
 const exists=async(id:number)=>(await db.select({id:s.boards.id}).from(s.boards).where(eq(s.boards.id,id))).length===1;
 const create=(name:string)=>createBoardFromTemplate(admin.id,`${name} ${suffix}`,null,null,{attachmentFields:["receipts"],fiscalYearId:yearId});

 // Newly created and empty: removable with the typed word, by admins only.
 const created=await create("Neu");
 assert.deepEqual(await yearBoardRemovalBlockers(yearId,created),[]);
 await assert.rejects(removeYearBoard(member,yearId,created,"LÖSCHEN"),/Administrationskonten/);
 await assert.rejects(removeYearBoard(admin,yearId,created,"ENTFERNEN"),/LÖSCHEN/);
 await removeYearBoard(admin,yearId,created,"LÖSCHEN");
 assert.equal(await exists(created),false);

 // An assigned existing empty board is removable as well.
 const assigned=await createBoardFromTemplate(admin.id,`Bestand ${suffix}`,null,null,{attachmentFields:["receipts"]});
 await assignBoardToYear(admin,assigned,yearId);
 await removeYearBoard(admin,yearId,assigned,"LÖSCHEN");
 assert.equal(await exists(assigned),false);

 // A card, even one in the card recycle bin, blocks the removal for good.
 const withCard=await create("Karte");
 const [status]=await db.insert(s.boardStatuses).values({boardId:withCard,name:"Eingegangen",position:0}).returning();
 await db.insert(s.cards).values({boardId:withCard,statusId:status.id,title:"Antrag",applicant:"",token:randomUUID().replace(/-/g,"").slice(0,30),deletedAt:new Date()});
 await assert.rejects(removeYearBoard(admin,yearId,withCard,"LÖSCHEN"),/Karten/);
 assert.ok(await exists(withCard));

 // Public routing and boards of other years block too.
 const routed=await create("Formular");
 const [routedStatus]=await db.insert(s.boardStatuses).values({boardId:routed,name:"Eingegangen",position:0}).returning();
 const [location]=await db.insert(s.locations).values({name:`Ort ${suffix}`,module:"finance",targetBoardId:routed,targetStatusId:routedStatus.id}).returning();
 await assert.rejects(removeYearBoard(admin,yearId,routed,"LÖSCHEN"),/Öffentliche Formulare/);
 await db.delete(s.locations).where(eq(s.locations.id,location.id));
 const otherYear=await createFiscalYear(admin,Y===9998?Y-1:Y+1);
 await assert.rejects(removeYearBoard(admin,otherYear,routed,"LÖSCHEN"),/nicht zu diesem Haushaltsjahr/);
 await removeYearBoard(admin,yearId,routed,"LÖSCHEN");
 assert.equal(await exists(routed),false);
});
