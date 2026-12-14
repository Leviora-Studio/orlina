// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { PDFDocument, PDFName } from "pdf-lib";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { defaultCashbookConfig } from "../lib/cashbook-types";
import { linkCardMeeting, cardMeetingInfo, meetingOptions } from "../lib/meetings/card-links";
import { planFinanceCard } from "../lib/meetings/finance";
import { uploadResultProtocol, currentResultProtocol } from "../lib/meetings/result-protocol";
import { setCashbookMeeting, entryWithDocuments, retryCashbookDocuments } from "../lib/cashbook/documents";
import { createCashbook, transitionCashbook, saveCashbookGrant } from "../lib/cashbook/service";
import { buildCashbookReport } from "../lib/cashbook/report";
import { buildMeetingApplications, buildFinanceApplications } from "../lib/reports/applications";
import { snapshotCashbookSources } from "../lib/cashbook/source-files";
import { lockApplicationCard } from "../lib/card-lock";
import { extractPdfText } from "../lib/pdf-text";
after(()=>pool.end());
async function pdf(text:string){const d=await PDFDocument.create();d.addPage().drawText(text);return Buffer.from(await d.save());}
test("linked meetings, physical annex/protocol copies, dated vouchers, modular reports and live access boundaries",async()=>{
 assert.match(new URL(process.env.DATABASE_URL!).pathname,/^\/orlina_workflows_test_/);const folder=process.env.UPLOAD_DIR!;assert.match(folder,/^\/(private\/)?tmp\/orlina-cashbook-test-/);await mkdir(folder,{recursive:true});
 const [owner,reader,outsider]=await db.insert(s.users).values(["owner","reader","outsider"].map((name,i)=>({username:`reports-${name}-${randomUUID()}`,role:i===0?"admin" as const:"user" as const}))).returning();
 const [board]=await db.insert(s.boards).values({name:"Reports applications",isApplicationBoard:true,ownerId:owner.id}).returning();
 const [incoming,accepted]=await db.insert(s.boardStatuses).values([{boardId:board.id,name:"Open"},{boardId:board.id,name:"Accepted",isLockColumn:true}]).returning();
 await db.insert(s.boardAccess).values({boardId:board.id,userId:reader.id,accessLevel:"write"});
 await db.insert(s.boardCardFields).values(["meeting","number","applicant","finance_request","annex_a","annex_b","student_card","receipts"].map(fieldKey=>({boardId:board.id,fieldKey,visible:true})));
 const [card,secondCard]=await db.insert(s.cards).values([1,2].map(i=>({boardId:board.id,statusId:incoming.id,title:`Synthetic application ${i}`,applicant:"Synthetic applicant",number:`TEST-${i}`,token:randomUUID()}))).returning();
 const [area]=await db.insert(s.meetingAreas).values({name:"Reports meetings",ownerId:owner.id,financeBoardId:board.id,financeTargetStatusId:incoming.id}).returning();
 await db.insert(s.meetingAreaAccess).values({areaId:area.id,userId:reader.id,accessLevel:"read"});
 const [meeting,secret]=await db.insert(s.meetings).values([{areaId:area.id,ownerId:owner.id,title:"June meeting",startsAt:new Date("2026-06-12T12:00Z")},{areaId:(await db.insert(s.meetingAreas).values({name:"Private",ownerId:owner.id}).returning())[0].id,ownerId:owner.id,title:"Inaccessible meeting"}]).returning();
 assert.equal((await meetingOptions(reader)).some(m=>m.id===secret.id),false);
 await assert.rejects(linkCardMeeting(outsider,card.id,meeting.id,-1));await assert.rejects(linkCardMeeting(reader,card.id,secret.id,-1));
 await linkCardMeeting(reader,card.id,meeting.id,-1);const info=await cardMeetingInfo(reader,card.id);assert.equal(info.id,meeting.id);
 const roots=await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId,meeting.id),eq(s.meetingTopics.isFinanceTopic,true)));assert.equal(roots.length,1);
 assert.equal((await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId,meeting.id),eq(s.meetingTopics.financeCardId,card.id)))).length,1);
 await assert.rejects(linkCardMeeting(reader,card.id,meeting.id,-1));
 const freshMeeting=(await db.select().from(s.meetings).where(eq(s.meetings.id,meeting.id)))[0];await planFinanceCard(owner,roots[0].id,secondCard.id,freshMeeting.revision);assert.equal((await cardMeetingInfo(owner,secondCard.id)).id,meeting.id);
 await db.update(s.cards).set({statusId:accepted.id}).where(eq(s.cards.id,card.id));await lockApplicationCard(owner,card.id,accepted.id);
 const docs=[];for(const kind of ["finance_request","annex_a","annex_b","student_card"] as const){const bytes=await pdf(kind);const path=`${randomUUID()}.pdf`;await writeFile(join(folder,path),bytes);docs.push({cardId:secondCard.id,kind,filename:`${kind}.pdf`,path,mime:"application/pdf",size:bytes.length,uploadedBy:owner.id});}
 // Sources on the frozen application are created before locking in real workflows.
 await db.insert(s.attachments).values(docs);
 const [receipt]=await db.insert(s.attachments).values({cardId:secondCard.id,kind:"other",uploadPurpose:"receipt",filename:"receipt.pdf",path:docs[0].path,mime:"application/pdf",size:docs[0].size}).returning();
 await db.update(s.cards).set({statusId:accepted.id}).where(eq(s.cards.id,secondCard.id));await lockApplicationCard(owner,secondCard.id,accepted.id);
 const bookId=await createCashbook(owner,"Reports book");await saveCashbookGrant(owner,bookId,"user",reader.id,"read");const book=(await db.select().from(s.cashbooks).where(eq(s.cashbooks.id,bookId)))[0];book.config={...defaultCashbookConfig,sourceBoardIds:[board.id]};
 const payment={cardId:secondCard.id,business:false,number:"TEST-2",receiptIds:[receipt.id],amount:70000,budgetTitle:"1200",holder:"Sample",iban:"DE89370400440532013000",bank:"Sample bank",purpose:"Sample payment",place:"",date:""};
 const snapshots=await snapshotCashbookSources(owner,book,payment);assert.deepEqual(snapshots.map(f=>f.kind),["application","annex_a","annex_b","receipt"]);assert.equal((await stat(join(folder,snapshots[1].path))).ino===(await stat(join(folder,docs[1].path))).ino,false);
 await db.update(s.cashbooks).set({config:{...book.config,bookingNumbering:{prefix:"B",digits:4,year:"2026",code:"KÖT"}}}).where(eq(s.cashbooks.id,bookId));
 const entries=await db.insert(s.cashbookEntries).values([1,2].map(i=>({cashbookId:bookId,creatorId:owner.id,state:"posted",role:"finance" as const,data:{...payment,amount:i*70000},files:snapshots,authorizedAt:new Date(),createdAt:new Date("2026-06-10T12:00Z")}))).returning();assert.match(entries[0].bookingNumber!,/^B-0001-2026-KÖT$/);
 await retryCashbookDocuments();assert.equal((await entryWithDocuments(entries[0])).files.some(f=>f.kind==="voucher"),false);
 await transitionCashbook(owner,entries[0].id,entries[0].revision,"bookingDate",{date:"2026-06-15"});
 const enriched=await entryWithDocuments(entries[0]);assert.equal(enriched.files.filter(f=>f.kind==="voucher"&&!f.obsolete).length,1);assert.equal(enriched.meeting?.id,meeting.id);
 const protocolContent=await pdf("Synthetic RESULT PROTOCOL June");let currentMeeting=(await db.select().from(s.meetings).where(eq(s.meetings.id,meeting.id)))[0];
 await assert.rejects(uploadResultProtocol(reader,meeting.id,currentMeeting.revision,new File([new Uint8Array(protocolContent)],"Protocol.pdf",{type:"application/pdf"})));
 await uploadResultProtocol(owner,meeting.id,currentMeeting.revision,new File([new Uint8Array(protocolContent)],"Protocol.pdf",{type:"application/pdf"}));
 const first=await entryWithDocuments(entries[0]),second=await entryWithDocuments(entries[1]),p1=first.files.find(f=>f.kind==="protocol"&&!f.obsolete)!,p2=second.files.find(f=>f.kind==="protocol"&&!f.obsolete)!;assert.ok(p1&&p2);assert.equal(p1.path,p2.path);const protocol=(await currentResultProtocol(meeting.id))!;assert.notEqual((await stat(join(folder,p1.path))).ino,(await stat(join(folder,protocol.path))).ino);
 await unlink(join(folder,protocol.path));await transitionCashbook(owner,entries[1].id,entries[1].revision,"bookingDate",{date:"2026-06-16"});assert.equal((await entryWithDocuments(entries[1])).files.some(f=>f.kind==="voucher"&&!f.obsolete),true);
 const [fb]=await db.insert(s.financeBoards).values({name:"Reports HHP",ownerId:owner.id,cashbookId:bookId}).returning();await db.insert(s.financePlanItems).values({financeBoardId:fb.id,title:"Culture",haushaltstitel:"1200",kind:"expense",plannedAmount:300000,yearEndReserve:250000});
 const bytes=await buildCashbookReport(owner,bookId,{year:2026,month:6,modules:["protocols","ledger","titles","budget","documents"],financeBoardId:fb.id});const doc=await PDFDocument.load(bytes);assert.ok(doc.getPageCount()>12);assert.ok(doc.catalog.get(PDFName.of("Outlines")));await writeFile(join(folder,"report-preview.pdf"),bytes);
 const {text}=await extractPdfText(bytes);assert.equal(text.split("Synthetic RESULT PROTOCOL June").length-1,1);assert.match(text,/B-0001-2026-KÖT/);assert.match(text,/Budgetverbrauch/);
 await assert.rejects(buildCashbookReport(outsider,bookId,{year:2026,month:null,modules:["ledger"],financeBoardId:null}));
 const financePdf=await buildFinanceApplications(owner,fb.id);assert.ok((await PDFDocument.load(financePdf)).getPageCount()>3);const meetingPdf=await buildMeetingApplications(owner,meeting.id,["applications"]);assert.ok((await PDFDocument.load(meetingPdf)).getPageCount()>3);
 // Accounting values remain immutable despite supplementary documents.
 await assert.rejects(db.update(s.cashbookEntries).set({data:{...payment,amount:1}}).where(eq(s.cashbookEntries.id,entries[0].id)));
 const immutable=(await db.select().from(s.cashbookEntries).where(eq(s.cashbookEntries.id,entries[0].id)))[0];assert.deepEqual(immutable.files,snapshots);assert.equal(immutable.data.amount,70000);
 await assert.rejects(setCashbookMeeting(reader,entries[0].id,meeting.id,(await entryWithDocuments(immutable)).documentState.revision));
 // Replacement after closure refreshes all book copies and retains the earlier version.
 currentMeeting=(await db.select().from(s.meetings).where(eq(s.meetings.id,meeting.id)))[0];
 await db.update(s.meetings).set({state:"closed",revision:currentMeeting.revision+1}).where(eq(s.meetings.id,meeting.id));
 const replacement=await pdf("REPLACED RESULT PROTOCOL June");await uploadResultProtocol(owner,meeting.id,currentMeeting.revision+1,new File([new Uint8Array(replacement)],"Replacement.pdf",{type:"application/pdf"}));
 const replaced=await entryWithDocuments(immutable);assert.equal(replaced.files.filter(f=>f.kind==="protocol"&&!f.obsolete).length,1);assert.ok(replaced.files.some(f=>f.kind==="protocol"&&f.obsolete));assert.equal(replaced.files.filter(f=>f.kind==="voucher"&&!f.obsolete).length,1);
 const latestPdf=await buildCashbookReport(owner,bookId,{year:2026,month:6,modules:["protocols"],financeBoardId:null});const latestText=(await extractPdfText(latestPdf)).text;assert.equal(latestText.split("REPLACED RESULT PROTOCOL June").length-1,1);assert.equal(latestText.includes("Synthetic RESULT PROTOCOL June"),false);
 // A book writer may choose an override; it survives subsequent changes at the application.
 await saveCashbookGrant(owner,bookId,"user",reader.id,"write");await setCashbookMeeting(reader,immutable.id,meeting.id,replaced.documentState.revision);
 const [july]=await db.insert(s.meetings).values({areaId:area.id,ownerId:owner.id,title:"July meeting",startsAt:new Date("2026-07-12T12:00Z")}).returning();
 await linkCardMeeting(owner,secondCard.id,july.id,(await cardMeetingInfo(owner,secondCard.id)).revision);
 assert.equal((await entryWithDocuments(immutable)).meeting?.id,meeting.id);assert.equal((await entryWithDocuments(entries[1])).meeting?.id,july.id);
 const overridden=await entryWithDocuments(immutable);await setCashbookMeeting(reader,immutable.id,null,overridden.documentState.revision);assert.equal((await entryWithDocuments(immutable)).meeting?.id,july.id);
 // Relinking withdraws only the still open finance sub-item of the previous open meeting; treated items stay treated.
 const [august,september]=await db.insert(s.meetings).values([{areaId:area.id,ownerId:owner.id,title:"August meeting",startsAt:new Date("2026-08-12T12:00Z")},{areaId:area.id,ownerId:owner.id,title:"September meeting",startsAt:new Date("2026-09-12T12:00Z")}]).returning();
 await linkCardMeeting(owner,secondCard.id,august.id,(await cardMeetingInfo(owner,secondCard.id)).revision);
 const financeItem=async(meetingId:number)=>(await db.select().from(s.meetingTopics).where(and(eq(s.meetingTopics.meetingId,meetingId),eq(s.meetingTopics.financeCardId,secondCard.id))))[0];
 assert.equal((await financeItem(july.id)).state,"withdrawn");
 await db.update(s.meetingTopics).set({state:"treated"}).where(eq(s.meetingTopics.id,(await financeItem(august.id)).id));
 await linkCardMeeting(owner,secondCard.id,september.id,(await cardMeetingInfo(owner,secondCard.id)).revision);
 assert.equal((await financeItem(august.id)).state,"treated");
 assert.equal((await financeItem(september.id)).state,"scheduled");
 console.log(`Report preview: ${join(folder,"report-preview.pdf")}`);
});
