// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {eq} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createCashbook} from "../lib/cashbook/service";
import {cashbookFinanceProjection} from "../lib/cashbook/finance";
after(()=>pool.end());
test("cashbook live forecast keeps overpayments and payments of expired applications",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const [owner]=await db.insert(s.users).values({username:`live-forecast-${randomUUID()}`,role:"admin"}).returning();
 const [account]=await db.insert(s.accounts).values({name:`Live forecast ${randomUUID()}`}).returning();
 const [board]=await db.insert(s.boards).values({ownerId:owner.id,name:"Live forecast source",isApplicationBoard:true}).returning();
 const [open,completed,expired]=await db.insert(s.boardStatuses).values([{boardId:board.id,name:"Open",position:0},{boardId:board.id,name:"Paid",position:1},{boardId:board.id,name:"Expired",position:2}]).returning();
 await db.update(s.boards).set({completedStatusId:completed.id}).where(eq(s.boards.id,board.id));
 const [overpaid,partly,unpaid]=await db.insert(s.cards).values(["AN-1","AN-2","AN-3"].map(number=>({boardId:board.id,statusId:open.id,title:number,applicant:"Synthetic",token:randomUUID(),number}))).returning();
 await db.insert(s.cardBudgetPlans).values([
  {cardId:overpaid.id,allocations:[{amount:10000,budgetTitle:"1200",accountId:account.id}]},
  {cardId:partly.id,allocations:[{amount:8000,budgetTitle:"1300",accountId:account.id}]},
  {cardId:unpaid.id,allocations:[{amount:7000,budgetTitle:"1400",accountId:account.id}]},
 ]);
 const bookId=await createCashbook(owner,"Live forecast ledger");
 const [finance]=await db.insert(s.financeBoards).values({name:"Live forecast",ownerId:owner.id,cashbookId:bookId}).returning();
 await db.insert(s.financeBoardSources).values({financeBoardId:finance.id,boardId:board.id,accountId:account.id,expiredStatusId:expired.id});
 const payment={business:false,receiptIds:[],holder:"Synthetic",iban:"DE89370400440532013000",bank:"Bank",purpose:"",place:"",date:""};
 await db.insert(s.cashbookEntries).values([
  {cashbookId:bookId,creatorId:owner.id,role:"speaker",state:"posted",authorizedAt:new Date(),data:{...payment,cardId:overpaid.id,number:"AN-1",budgetTitle:"1200",amount:15000}},
  {cashbookId:bookId,creatorId:owner.id,role:"speaker",state:"posted",authorizedAt:new Date(),data:{...payment,cardId:partly.id,number:"AN-2",budgetTitle:"1300",amount:3000}},
  {cashbookId:bookId,creatorId:owner.id,role:"speaker",state:"posted",authorizedAt:new Date(),data:{...payment,cardId:partly.id,number:"AN-2",budgetTitle:"1500",amount:2500}},
 ]);
 const project=()=>cashbookFinanceProjection(finance,[board.id],[account.id]);
 let projection=await project();
 assert.equal(projection.live.get("1200"),15000,"payments above the plan stay visible for open applications");
 assert.equal(projection.live.get("1300"),8000,"open applications count at least their plan");
 assert.equal(projection.live.get("1400"),7000,"unpaid open applications count their plan");
 assert.equal(projection.live.get("1500"),2500,"payments on unplanned titles always count");
 await db.update(s.cards).set({statusId:expired.id}).where(eq(s.cards.id,partly.id));
 await db.update(s.cards).set({statusId:expired.id}).where(eq(s.cards.id,unpaid.id));
 projection=await project();
 assert.equal(projection.live.get("1300"),3000,"expired applications keep their payments in live");
 assert.equal(projection.actual.get("1300"),3000,"expired applications keep their payments in actual");
 assert.equal(projection.live.get("1400"),undefined,"expired applications drop their unpaid plan");
 await db.update(s.cards).set({statusId:completed.id}).where(eq(s.cards.id,overpaid.id));
 projection=await project();
 assert.equal(projection.live.get("1200"),15000,"completed applications count their payments");
 await db.update(s.cards).set({statusId:open.id}).where(eq(s.cards.id,partly.id));
 assert.equal((await project()).live.get("1300"),8000,"leaving the expired column restores the plan");
});
