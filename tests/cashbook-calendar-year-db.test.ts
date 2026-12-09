// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test,after} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {eq} from "drizzle-orm";
import {db,pool} from "../lib/db";
import * as s from "../lib/db/schema";
import {defaultCashbookConfig} from "../lib/cashbook-types";
import {createCashbook,saveCashbookConfig,transitionCashbook} from "../lib/cashbook/service";
import {buildCashbookReport} from "../lib/cashbook/report";
import {extractPdfText} from "../lib/pdf-text";
import {purgeTestResource} from "./helpers/trash-cleanup";
after(()=>pool.end());
test("cashbooks own a protected calendar year and accept late prior-year bookings while rejecting other years in service and SQL",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);assert.match(process.env.UPLOAD_DIR??"",/^\/(private\/)?tmp\/orlina-cashbook-test-/);
 const [owner]=await db.insert(s.users).values({username:`annual-${randomUUID()}`,role:"admin"}).returning();let id:number|undefined;
 try{
  await assert.rejects(createCashbook(owner,"Invalid year",2026.5));id=await createCashbook(owner,"Annual book",2026);
  const config={...defaultCashbookConfig,bookingNumbering:{prefix:"B",digits:4,year:"2026",code:"KÖT"}};
  await saveCashbookConfig(owner,id,0,config,null,2027);let book=(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,id)))[0];assert.equal(book.year,2027);assert.equal(book.config.bookingNumbering.year,"2027");
  await saveCashbookConfig(owner,id,1,book.config,null,2026);book=(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,id)))[0];assert.equal(book.year,2026);
  const data={business:true,cardId:null,receiptIds:[],number:"G-ANNUAL",amount:12345,budgetTitle:"1200",holder:"Synthetic holder",iban:"DE89370400440532013000",bank:"Synthetic bank",purpose:"Late annual expense",place:"",date:""};
  // The allocator derives the year from the book, even if a legacy config string differs.
  await db.update(s.cashbooks).set({config:{...book.config,bookingNumbering:{...book.config.bookingNumbering,year:"2027"}}}).where(eq(s.cashbooks.id,id));
  const [entry,undated]=await db.insert(s.cashbookEntries).values([1,2].map(i=>({cashbookId:id!,creatorId:owner.id,state:"posted",role:"speaker" as const,data:{...data,number:`G-ANNUAL-${i}`},authorizedAt:new Date("2027-01-02T12:00Z"),createdAt:new Date("2027-01-02T11:00Z")}))).returning();assert.equal(entry.bookingNumber,"B-0001-2026-KÖT");
  await assert.rejects(saveCashbookConfig(owner,id,book.revision,book.config,null,2027),/unveränderlich/);await assert.rejects(db.update(s.cashbooks).set({year:2027}).where(eq(s.cashbooks.id,id)));
  for(const date of ["2027-01-02","2025-12-31"])await assert.rejects(transitionCashbook(owner,entry.id,0,"bookingDate",{date}),/Kassenbuchjahr 2026/);
  await assert.rejects(db.update(s.cashbookEntries).set({bookingDate:"2027-01-02"}).where(eq(s.cashbookEntries.id,entry.id)));
  assert.equal((await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id,entry.id)))[0].bookingDate,null);
  await transitionCashbook(owner,entry.id,0,"bookingDate",{date:"2026-12-30"});assert.equal((await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id,entry.id)))[0].bookingDate,"2026-12-30");
  const bytes=await buildCashbookReport(owner,id,{month:null,modules:["ledger"],financeBoardId:null});const {text}=await extractPdfText(bytes);assert.match(text,/Jahresreport 2026/);assert.match(text,/30\.12\.2026/);assert.match(text,new RegExp(undated.bookingNumber!));
  await assert.rejects(buildCashbookReport(owner,id,{year:2027,month:null,modules:["ledger"],financeBoardId:null}),/Kassenbuchjahr 2026/);
 }finally{if(id)await purgeTestResource("cashbook",id);await db.delete(s.users).where(eq(s.users.id,owner.id));}
});
