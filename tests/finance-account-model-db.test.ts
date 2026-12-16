// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {eq,inArray} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {createCashbook} from "../lib/cashbook/service";
import {loadFinanceData} from "../lib/finance-data";
import {writeBudgetPlan} from "../lib/card-budget-plan-db";
import {getCashbookBudgetTitles,validateCashbookBudgetTitle} from "../lib/budget-title-catalog";
import {cardPlanYear} from "../lib/finance-accounts";
import {accountApplicationCardIds,cashbookCardAllowed} from "../lib/cashbook/eligibility";
import {cashbookCandidates} from "../lib/cashbook/projection";
import {systemUserId} from "../lib/system-user";
after(()=>pool.end());

test("account-based finance overviews collect plans and bookings of one account and year from every board",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);
 const suffix=randomUUID();
 const [owner,writer]=await db.insert(s.users).values([{username:`account-model-owner-${suffix}`,role:"admin" as const},{username:`account-model-writer-${suffix}`,role:"user" as const}]).returning();
 const [site,other]=await db.insert(s.accounts).values([{name:`Standort ${suffix}`},{name:`Anderes Konto ${suffix}`}]).returning();
 const [site2026,other2026]=await db.insert(s.financeBoards).values([{name:"Standort 2026",ownerId:owner.id,legacySources:false,accountId:site.id,year:2026},{name:"Anderes 2026",ownerId:owner.id,legacySources:false,accountId:other.id,year:2026}]).returning();
 await db.insert(s.financePlanItems).values([
  {financeBoardId:site2026.id,kind:"expense",haushaltstitel:"1200",title:"Material",plannedAmount:100000,position:0},
  {financeBoardId:site2026.id,kind:"expense",haushaltstitel:"1300",title:"Fahrten",plannedAmount:50000,position:1},
  {financeBoardId:other2026.id,kind:"expense",haushaltstitel:"1200",title:"Material",plannedAmount:100000,position:0},
 ]);
 const [legacy]=await db.insert(s.financeBoards).values({name:"Bestand",ownerId:owner.id}).returning();
 assert.equal(legacy.legacySources,true,"rows without explicit version keep the source-board model");
 await assert.rejects(db.update(s.financeBoards).set({legacySources:false}).where(eq(s.financeBoards.id,legacy.id)),"the version is immutable");
 await assert.rejects(db.insert(s.financeBoards).values({name:"Doppelt",ownerId:owner.id,legacySources:false,accountId:site.id,year:2026}),"one overview per account and year");
 await assert.rejects(db.insert(s.financeBoards).values({name:"Ohne Konto",ownerId:owner.id,legacySources:false}),"account and year are required");

 const [siteBoard,committee]=await db.insert(s.boards).values([{ownerId:owner.id,name:"Standortboard",isApplicationBoard:true},{ownerId:owner.id,name:"Gremium",isApplicationBoard:true}]).returning();
 await assert.rejects(db.insert(s.financeBoardSources).values({financeBoardId:site2026.id,boardId:siteBoard.id}),"account-based overviews have no source boards");
 const [open,paid,expired,cOpen]=await db.insert(s.boardStatuses).values([{boardId:siteBoard.id,name:"Offen",position:0},{boardId:siteBoard.id,name:"Bezahlt",position:1},{boardId:siteBoard.id,name:"Verfallen",position:2},{boardId:committee.id,name:"Offen",position:0}]).returning();
 await db.update(s.boards).set({completedStatusId:paid.id,expiredStatusId:expired.id,defaultAccountId:site.id}).where(eq(s.boards.id,siteBoard.id));
 await db.update(s.boards).set({defaultAccountId:site.id}).where(eq(s.boards.id,committee.id));
 await db.insert(s.boardAccounts).values([{boardId:siteBoard.id,accountId:site.id},{boardId:committee.id,accountId:site.id},{boardId:committee.id,accountId:other.id}]);
 await db.insert(s.boardAccess).values([{boardId:siteBoard.id,userId:writer.id,accessLevel:"write"},{boardId:committee.id,userId:writer.id,accessLevel:"write"}]);
 await db.insert(s.boardCardFields).values([siteBoard.id,committee.id].flatMap(boardId=>["number","applicant"].map(fieldKey=>({boardId,fieldKey,visible:true}))));
 const card=(boardId:number,statusId:number,number:string,createdAt=new Date("2026-03-01T10:00Z"))=>({boardId,statusId,title:number,applicant:"Synthetic",token:randomUUID(),number,createdAt});
 const [local,shared,later,overpaid,lapsed]=await db.insert(s.cards).values([
  card(siteBoard.id,open.id,"S-1"),card(committee.id,cOpen.id,"G-1"),card(siteBoard.id,open.id,"S-2"),card(siteBoard.id,open.id,"S-3"),card(siteBoard.id,expired.id,"S-4"),
 ]).returning();

 // Planning: only board accounts, titles from the account's overview of the plan year.
 assert.equal(await writeBudgetPlan(writer,local.id,0,[{amount:"100",budgetTitle:"1200",accountId:site.id}]),1);
 await assert.rejects(writeBudgetPlan(writer,local.id,1,[{amount:"100",budgetTitle:"1200",accountId:other.id}],{confirmAccountChange:true}),/freigegeben/);
 await assert.rejects(writeBudgetPlan(writer,local.id,1,[{amount:"100",budgetTitle:"9999",accountId:site.id}]),/Haushaltstitel/);
 assert.equal(await writeBudgetPlan(writer,shared.id,0,[{amount:"50",budgetTitle:"1300",accountId:site.id},{amount:"80",budgetTitle:"1200",accountId:other.id}],{confirmAccountChange:true}),1);
 const [area]=await db.insert(s.meetingAreas).values({name:`Gremium ${suffix}`,ownerId:owner.id}).returning();
 const [meeting]=await db.insert(s.meetings).values({areaId:area.id,ownerId:owner.id,title:"Januar 2027",startsAt:new Date("2027-01-14T17:00Z")}).returning();
 await db.insert(s.cardMeetingLinks).values({cardId:later.id,meetingId:meeting.id,updatedBy:owner.id});
 assert.equal(await cardPlanYear(later.id),2027,"the linked meeting decides the plan year");
 assert.equal(await cardPlanYear(local.id),2026,"without meeting the creation year counts");
 await assert.rejects(writeBudgetPlan(writer,later.id,0,[{amount:"70",budgetTitle:"1200",accountId:site.id}]),/keine Finanzübersicht für 2027/);
 const [site2027]=await db.insert(s.financeBoards).values({name:"Standort 2027",ownerId:owner.id,legacySources:false,accountId:site.id,year:2027}).returning();
 await db.insert(s.financePlanItems).values({financeBoardId:site2027.id,kind:"expense",haushaltstitel:"1200",title:"Material",plannedAmount:100000,position:0});
 assert.equal(await writeBudgetPlan(writer,later.id,0,[{amount:"70",budgetTitle:"1200",accountId:site.id}]),1);
 await db.insert(s.cardBudgetPlans).values([
  {cardId:overpaid.id,allocations:[{amount:10000,budgetTitle:"1200",accountId:site.id}]},
  {cardId:lapsed.id,allocations:[{amount:9000,budgetTitle:"1300",accountId:site.id}]},
 ]);

 // Cashbooks: one per account and year; titles from the overview of that year.
 const book2026=await createCashbook(owner,"Kasse Standort 2026",2026,site.id);
 await assert.rejects(createCashbook(owner,"Zweite Kasse",2026,site.id),/bereits ein Kassenbuch für 2026/);
 const book2027=await createCashbook(owner,"Kasse Standort 2027",2027,site.id);
 const [bookRow]=await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book2026));
 assert.deepEqual((await getCashbookBudgetTitles(bookRow)).map(o=>o.value),["1200","1300"]);
 await assert.rejects(validateCashbookBudgetTitle(db,bookRow,"9999"),/Haushaltstitel/);
 const payment={business:false,receiptIds:[],holder:"Synthetic",iban:"DE89370400440532013000",bank:"Bank",purpose:"",place:"",date:""};
 const posted=(cashbookId:number,cardId:number|null,number:string,budgetTitle:string,amount:number)=>({cashbookId,creatorId:owner.id,role:"speaker" as const,state:"posted" as const,authorizedAt:new Date(),data:{...payment,cardId,number,budgetTitle,amount}});
 await db.insert(s.cashbookEntries).values([
  posted(book2026,local.id,"S-1","1200",4000),
  posted(book2027,local.id,"S-1","1200",3000),
  posted(book2026,overpaid.id,"S-3","1200",15000),
  posted(book2026,lapsed.id,"S-4","1300",2000),
  posted(book2026,null,"G-001","1300",1000),
 ]);
 await assert.rejects(db.update(s.cashbooks).set({accountId:other.id}).where(eq(s.cashbooks.id,book2026)),"the account is fixed after the first posting");
 await assert.rejects(db.update(s.financeBoards).set({cashbookId:book2026}).where(eq(s.financeBoards.id,site2026.id)),"no manual cashbook link");

 // Unlocked applications already show their planned amount but are not bookable yet.
 const unlocked=await loadFinanceData(site2026);
 assert.equal(unlocked.cardRows.find(row=>row.number==="G-1")!.approvedAmount,5000,"amount shows before locking");
 assert.equal((await accountApplicationCardIds(site.id,2026)).size,0,"unlocked cards are not bookable");
 await db.update(s.cards).set({lockedAt:new Date(),lockedBy:owner.id}).where(inArray(s.cards.id,[local.id,shared.id,later.id,overpaid.id,lapsed.id]));
 const data=await loadFinanceData((await db.select().from(s.financeBoards).where(eq(s.financeBoards.id,site2026.id)))[0]);
 // Cashbook selection: exactly the locked applications of the list, regardless of personal board rights.
 const [bookkeeper]=await db.insert(s.users).values({username:`account-model-bookkeeper-${suffix}`,role:"user" as const}).returning();
 const [personalBook]=await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book2026));
 const [personalShared]=await db.select().from(s.cards).where(eq(s.cards.id,shared.id));
 assert.equal(await cashbookCardAllowed(bookkeeper,personalBook,personalShared,committee),false,"person-owned account cashbooks keep the board-access requirement");
 assert.deepEqual(await cashbookCandidates(bookkeeper,personalBook),[],"person-owned account cashbooks list no inaccessible applications");
 // Fiscal-year cashbooks belong to the system; only they bypass the person's own board rights.
 await db.update(s.cashbooks).set({ownerId:await systemUserId()}).where(inArray(s.cashbooks.id,[book2026,book2027]));
 const [bookRow2026]=await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book2026));
 assert.deepEqual([...await accountApplicationCardIds(site.id,2026)].sort((a,b)=>a-b),[local.id,shared.id,overpaid.id,lapsed.id].sort((a,b)=>a-b),"2027 card S-2 is not in the 2026 list");
 assert.deepEqual((await cashbookCandidates(bookkeeper,bookRow2026)).map(row=>row.number).sort(),["G-1","S-1","S-3","S-4"]);
 const [sharedCard]=await db.select().from(s.cards).where(eq(s.cards.id,shared.id));
 assert.equal(await cashbookCardAllowed(bookkeeper,bookRow2026,sharedCard,committee),true,"no own board access required");
 assert.equal(await cashbookCardAllowed(bookkeeper,(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,book2027)))[0],sharedCard,committee),false,"other year");
 assert.equal(data.accountModel?.cashbook?.id,book2026);
 const rows=new Map(data.cardRows.map(row=>[row.number,row]));
 assert.deepEqual([...rows.keys()].sort(),["G-1","S-1","S-3","S-4"],"plans on the account from every board, not the 2027 card");
 assert.equal(rows.get("G-1")!.breakdown!.find(r=>r.title==="1300")!.approved,5000,"only rows on this account");
 assert.equal(rows.get("G-1")!.breakdown!.some(r=>r.title==="1200"),false);
 assert.equal(rows.get("S-1")!.breakdown!.find(r=>r.title==="1200")!.paid,7000,"paid across all cashbooks of the account");
 assert.equal(rows.get("S-1")!.breakdown!.find(r=>r.title==="1200")!.outstanding,3000);
 assert.equal(data.actual.rows.find(r=>r.haushaltstitel==="1200")!.spent,19000,"actual: only this year's cashbook");
 assert.equal(data.actual.rows.find(r=>r.haushaltstitel==="1300")!.spent,3000);
 // Live 1200: bookings 4000+15000, plus S-1 missing 10000-7000; overpaid S-3 stays 15000.
 assert.equal(data.live.rows.find(r=>r.haushaltstitel==="1200")!.spent,22000);
 // Live 1300: bookings 2000+1000 (expired S-4 keeps its payment), plus G-1 plan 5000.
 assert.equal(data.live.rows.find(r=>r.haushaltstitel==="1300")!.spent,8000);

 const otherData=await loadFinanceData(other2026);
 assert.deepEqual(otherData.cardRows.map(row=>row.number),["G-1"]);
 assert.equal(otherData.live.rows.find(r=>r.haushaltstitel==="1200")!.spent,8000,"no cashbook yet: open plans only");
 assert.equal(otherData.accountModel?.cashbook,null);

 const nextYear=await loadFinanceData(site2027);
 assert.deepEqual(nextYear.cardRows.map(row=>row.number).sort(),["S-1","S-2"],"2027: plans of that year and cards booked in its cashbook");
 assert.equal(nextYear.actual.rows[0].spent,3000);

 await db.update(s.cards).set({statusId:paid.id}).where(eq(s.cards.id,local.id));
 const completed=await loadFinanceData(site2026);
 assert.equal(completed.live.rows.find(r=>r.haushaltstitel==="1200")!.spent,19000,"completed applications count only their payments");
});
