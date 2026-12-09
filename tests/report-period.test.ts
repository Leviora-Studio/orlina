// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectReportEntries, reportOptionsSchema } from "../lib/reports/period";
import { formatBookingNumber } from "../lib/cashbook/booking-number";
const entry=(id:number,date:string|null,createdAt:string,correctsId:number|null=null)=>({id,bookingDate:date,createdAt:new Date(createdAt),correctsId,state:"posted"});
test("period assignment uses booking dates and warns only about still-undated entries created within the period in Berlin",()=>{
 const rows=[entry(1,"2026-04-02","2026-03-25T12:00:00Z"),entry(2,null,"2026-03-25T12:00:00Z"),entry(3,"2026-03-01","2026-02-10T12:00:00Z"),entry(4,null,"2026-03-31T22:30:00Z"),entry(5,null,"2026-02-28T23:30:00Z")];
 const march=selectReportEntries(rows,2026,3);assert.deepEqual(march.rows.map(r=>r.id),[3]);assert.deepEqual(march.undated.map(r=>r.id),[2,5]);const april=selectReportEntries(rows,2026,4);assert.deepEqual(april.rows.map(r=>r.id),[1]);assert.deepEqual(april.undated.map(r=>r.id),[4]);
});
test("correction chains are resolved globally before period totals; the table retains all historical stands",()=>{
 const rows=[entry(1,"2026-03-10","2026-03-01T12:00Z"),entry(2,"2026-04-10","2026-04-01T12:00Z",1),entry(3,"2026-04-12","2026-04-12T12:00Z",2)];assert.deepEqual(selectReportEntries(rows,2026,3).effective,[]);const april=selectReportEntries(rows,2026,4);assert.deepEqual(april.rows.map(e=>e.id),[2,3]);assert.deepEqual(april.effective.map(e=>e.id),[3]);assert.deepEqual(selectReportEntries(rows,2026,null).cumulative.map(e=>e.id),[3]);
});
test("modular report selection rejects duplicates and invalid dates, and numbering supports year and location without truncation",()=>{
 assert.equal(reportOptionsSchema.safeParse({year:2026,month:13,modules:["ledger"],financeBoardId:null}).success,false);assert.equal(reportOptionsSchema.safeParse({year:2026,month:null,modules:["ledger","ledger"],financeBoardId:null}).success,false);assert.equal(reportOptionsSchema.safeParse({year:2026,month:6,modules:["protocols"],financeBoardId:null}).success,true);assert.equal(formatBookingNumber({prefix:"B",digits:4,year:"2026",code:"KÖT"},1),"B-0001-2026-KÖT");assert.equal(formatBookingNumber({prefix:"B",digits:2,year:"2027",code:""},1000),"B-1000-2027");assert.equal(formatBookingNumber({prefix:"B",digits:4,code:"KÖT"},1),"B-0001-KÖT");
});
