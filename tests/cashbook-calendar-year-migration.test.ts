// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,mkdir,readFile,writeFile,copyFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Pool} from "pg";
import {drizzle} from "drizzle-orm/node-postgres";
import {migrate} from "drizzle-orm/node-postgres/migrator";
test("annual upgrade preserves bookings and trashed books, prioritizes actual booking dates and restores every guard",{skip:!process.env.TEST_CASHBOOK_YEAR_MIGRATION_URL},async()=>{
 const url=process.env.TEST_CASHBOOK_YEAR_MIGRATION_URL!;assert.match(new URL(url).pathname,/^\/orlina_workflows_test_/);const pool=new Pool({connectionString:url}),folder=await mkdtemp(join(tmpdir(),"orlina-year-migration-"));
 try{
  assert.equal((await pool.query("select count(*) from information_schema.tables where table_schema='public'")).rows[0].count,"0");
  const journal=JSON.parse(await readFile("drizzle/meta/_journal.json","utf8"));journal.entries=journal.entries.filter((e:{idx:number})=>e.idx<116);await mkdir(join(folder,"meta"));await writeFile(join(folder,"meta/_journal.json"),JSON.stringify(journal));for(const e of journal.entries)await copyFile(`drizzle/${e.tag}.sql`,join(folder,`${e.tag}.sql`));await migrate(drizzle(pool),{migrationsFolder:folder});
  const owner=(await pool.query("insert into users(username,role) values ('annual-migration-owner','admin') returning id")).rows[0].id;
  const config={speakerId:null,financeId:null,officeId:null,numbering:{prefix:"G",year:"",code:"",separator:"_",padding:3},bookingNumbering:{prefix:"B",digits:4,year:"2027"},sourceBoardIds:[],templatePath:null,mapping:{},purposeTemplate:"{{number}}"};
  const book=(await pool.query("insert into cashbooks(name,owner_id,config) values ('Annual migration',$1,$2) returning id",[owner,config])).rows[0].id;
  const payment={business:true,cardId:null,receiptIds:[],number:"G001",amount:10000,budgetTitle:"1200",holder:"Synthetic",iban:"DE89370400440532013000",bank:"Bank",purpose:"",place:"",date:""};
  await pool.query("insert into cashbook_entries(cashbook_id,creator_id,state,data,role,authorized_at,booking_date) values ($1,$2,'posted',$3,'speaker','2027-01-02T12:00Z','2026-12-30')",[book,owner,payment]);
  const trashed=(await pool.query("insert into cashbooks(name,owner_id,config,deleted_at) values ('Trashed annual migration',$1,$2,now()) returning id",[owner,{...config,bookingNumbering:{prefix:"B",digits:4,year:"2025"}}])).rows[0].id;
  const before=(await pool.query("select * from cashbook_entries order by id")).rows;
  await migrate(drizzle(pool),{migrationsFolder:"drizzle"});
  assert.deepEqual((await pool.query("select * from cashbook_entries order by id")).rows,before);
  const migrated=(await pool.query("select year,config from cashbooks where id=$1",[book])).rows[0];assert.equal(migrated.year,2026);assert.equal(migrated.config.bookingNumbering.year,"2026");assert.equal((await pool.query("select year from cashbooks where id=$1",[trashed])).rows[0].year,2025);
  await assert.rejects(pool.query("update cashbooks set year=2027 where id=$1",[book]));await assert.rejects(pool.query("update cashbooks set name='Changed' where id=$1",[trashed]));assert.equal((await pool.query("select tgenabled from pg_trigger where tgrelid='cashbooks'::regclass and tgname='trash_root'")).rows[0].tgenabled,"O");
 }finally{await pool.end();await rm(folder,{recursive:true,force:true});}
});
