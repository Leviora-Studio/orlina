// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test} from "node:test";
import assert from "node:assert/strict";
import {cashbookDateBounds,defaultCashbookDate,validCashbookYear} from "../lib/cashbook/calendar-year";
import {selectReportEntries,reportOptionsSchema} from "../lib/reports/period";
test("annual booking controls allow late entry without offering a date outside the cashbook year",()=>{
 assert.deepEqual(cashbookDateBounds(2026),{minDate:"2026-01-01",maxDate:"2026-12-31"});
 assert.equal(defaultCashbookDate(2026,"2027-01-02"),"2026-12-31");assert.equal(defaultCashbookDate(2026,"2026-12-30"),"2026-12-30");assert.equal(defaultCashbookDate(2027,"2026-12-30"),"2027-01-01");assert.equal(validCashbookYear(2026),true);for(const year of [0,1899,9999,2026.5,NaN])assert.equal(validCashbookYear(year),false);
});
test("reports accept the authoritative book year without a request-year input; annual warnings retain late undated entries",()=>{
 assert.equal(reportOptionsSchema.safeParse({month:null,modules:["ledger"],financeBoardId:null}).success,true);
 const entries=[{id:1,correctsId:null,state:"posted",bookingDate:"2026-12-30",createdAt:new Date("2027-01-02T12:00Z")},{id:2,correctsId:null,state:"posted",bookingDate:null,createdAt:new Date("2027-01-02T12:00Z")}];
 const annual=selectReportEntries(entries,2026,null);assert.deepEqual(annual.rows.map(e=>e.id),[1]);assert.deepEqual(annual.undated.map(e=>e.id),[2]);assert.deepEqual(selectReportEntries(entries,2026,12).undated,[]);
});
