// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { asResourceViewer } from "@/lib/system-user";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db, pool } from "@/lib/db";
import { attachments, boards, cards, cardMeetingLinks, cashbooks, cashbookEntries, cashbookSupplements, cashbookDocumentJobs, cashbookActivity, cashbookSupplementArchives, meetingAreas, meetings, meetingResultProtocols, users, type User } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { absPath } from "@/lib/attachments";
import { canAccessBoard } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { areaAccessLevel, requireMeeting } from "@/lib/meetings/access";
import { berlinInputDate } from "@/lib/meetings/validation";
import { formatDateTime } from "@/lib/dates";
import { formatCents } from "@/lib/money";
import type { CashbookFile, CashbookMeetingSnapshot } from "@/lib/cashbook-types";
import { copyAttachment, publishCopy, verifyCashbookFiles } from "./source-files";
import { lockEntryInBook, requireCashbook, requireCashbookEntry } from "./access";
import { isAccountYearArchived, isFiscalYearArchived } from "@/lib/archive-access";
import { ReportPdf } from "@/lib/reports/pdf";
const digest=(bytes:Buffer|string)=>createHash("sha256").update(bytes).digest("hex");
/** Layout version of the generated Buchungsbeleg. Raising it lets every posted, dated entry receive a newly rendered voucher; earlier vouchers remain as former versions. */
const VOUCHER_LAYOUT=3;

export async function cashbookDocumentState(entryId:number, reader: Pick<typeof db, "select"> = db) {
  const [supplement]=await reader.select().from(cashbookSupplements).where(eq(cashbookSupplements.entryId,entryId));
  const [job]=await reader.select().from(cashbookDocumentJobs).where(eq(cashbookDocumentJobs.entryId,entryId));
  return {meeting:supplement?.meeting??null,overrideId:supplement?.meetingOverrideId??null,overrideBy:supplement?.meetingOverrideBy??null,revision:supplement?.revision??-1,files:supplement?.files??[],error:job?.lastError??null};
}
export async function entryWithDocuments<T extends {id:number;files:CashbookFile[]}>(entry:T, reader: Pick<typeof db, "select"> = db) { const state=await cashbookDocumentState(entry.id, reader); return {...entry,files:[...entry.files,...state.files],meeting:state.meeting,documentState:state}; }

export async function setCashbookMeeting(user:User,entryId:number,meetingId:number|null,revision:number) {
  const {entry,book}=await requireCashbookEntry(user,entryId);await requireCashbook(user,book.id,"write");
  const meeting=meetingId==null?null:await requireMeeting(user,meetingId);
  await db.transaction(async tx=>{
    // The live person (not the session snapshot) must still read the meeting and write the book.
    const [actor]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");if(!actor?.isActive||actor.isSystem||actor.sessionVersion!==user.sessionVersion)throw new Error("Kein aktiver Schreibzugriff.");
    if(meeting){await tx.select().from(meetingAreas).where(eq(meetingAreas.id,meeting.areaId)).for("share");await tx.select().from(meetings).where(and(activeRows.meetings,eq(meetings.id,meeting.id))).for("share");await requireMeeting(actor,meeting.id,"read",tx);}
    await tx.select().from(cashbooks).where(and(activeRows.cashbooks,eq(cashbooks.id,book.id))).for("share");
    await requireCashbook(actor,book.id,"write",tx);
    await lockEntryInBook(tx,entryId,book.id);
    await tx.execute(sql`select queue_cashbook_documents(${entryId})`);
    const [current]=await tx.select().from(cashbookSupplements).where(eq(cashbookSupplements.entryId,entryId)).for("update");
    if((current?.revision??-1)!==revision)throw new Error("Die Sitzungszuordnung wurde geändert. Bitte neu laden.");
    const overrideBy=meetingId==null?null:actor.id;
    await tx.insert(cashbookSupplements).values({entryId,meetingOverrideId:meetingId,meetingOverrideBy:overrideBy,revision:revision+1}).onConflictDoUpdate({target:cashbookSupplements.entryId,set:{meetingOverrideId:meetingId,meetingOverrideBy:overrideBy,revision:revision+1}});
    await tx.insert(cashbookActivity).values({cashbookId:book.id,entryId,userId:user.id,type:"meeting_link",detail:{before:current?.meeting??null,after:meeting?{title:meeting.title}:null,comment:meeting?"Sitzung manuell verknüpft":"Sitzung wieder aus dem Antrag übernehmen"}});
  });
  await syncCashbookDocuments(entry.id);
}

/** Known domain messages of the document workflow; anything else (SQL, file system, PDF errors) is stored generically because cashbook viewers see the text. */
const DOCUMENT_ERRORS=/^(Die Prüfsumme des Ergebnisprotokolls|Kassenbuch nicht verfügbar\.|Unterlagen wurden zwischenzeitlich geändert|Die vorhandene Kassenbuchkopie|Die gespeicherte Datei liegt nicht im Kassenbuchbereich|Die Kassenbuchdatei „)/;
export function documentErrorText(error:unknown):string {
  return error instanceof Error&&Object.getPrototypeOf(error)===Error.prototype&&!("code" in error)&&!("cause" in error)&&DOCUMENT_ERRORS.test(error.message)?error.message:"Unterlagen konnten nicht ergänzt werden.";
}

/** Files are prepared without row locks; queue + source revisions protect the publication. */
export async function syncCashbookDocuments(entryId:number) {
  const client=await pool.connect();
  try {
    const lock=await client.query<{locked:boolean}>("select pg_try_advisory_lock($1,$2) locked",[0x4344,entryId]);if(!lock.rows[0]?.locked)return;
    try {
      const [job]=await db.select().from(cashbookDocumentJobs).where(eq(cashbookDocumentJobs.entryId,entryId));if(!job||job.completedRevision>=job.revision)return;
      const [row]=await db.select({entry:cashbookEntries,book:cashbooks}).from(cashbookEntries).innerJoin(cashbooks,eq(cashbooks.id,cashbookEntries.cashbookId)).where(and(activeRows.cashbookEntries,eq(cashbookEntries.id,entryId)));if(!row)return;
      const {entry,book}=row, state=await cashbookDocumentState(entryId);
      const [owner]=await db.select().from(users).where(eq(users.id,book.ownerId));
      const [source]=entry.data.cardId!=null?await db.select({card:cards,board:boards}).from(cards).innerJoin(boards,eq(boards.id,cards.boardId)).where(and(activeRows.cards,eq(cards.id,entry.data.cardId))):[];
      const [link]=entry.data.cardId==null?[]:await db.select().from(cardMeetingLinks).where(eq(cardMeetingLinks.cardId,entry.data.cardId));
      const meetingId=state.overrideId??link?.meetingId??null;
      const [linkedMeeting]=meetingId==null?[]:await db.select({meeting:meetings,area:meetingAreas}).from(meetings).innerJoin(meetingAreas,eq(meetingAreas.id,meetings.areaId)).where(and(activeRows.meetings,eq(meetings.id,meetingId)));
      // Person-owned cashbooks follow the owner's live meeting read access. System-owned
      // (fiscal-year) cashbooks must never elevate to global meeting admin: manual overrides
      // rely solely on `meeting_override_by`, and inherited card links copy protocols only when
      // the meeting area is explicitly bound to the card's application board.
      const ownerReads=!!linkedMeeting&&!!owner&&(owner.isSystem
        ? state.overrideId==null&&!!source&&linkedMeeting.area.financeBoardId===source.card.boardId
        : !!await areaAccessLevel(owner,linkedMeeting.area));
      let overrideReads=false;
      if(linkedMeeting&&!ownerReads&&state.overrideId!=null&&state.overrideBy!=null){const [author]=await db.select().from(users).where(eq(users.id,state.overrideBy));overrideReads=!!author&&!!await areaAccessLevel(author,linkedMeeting.area);}
      const meetingRow=linkedMeeting&&(ownerReads||overrideReads)?linkedMeeting:undefined;
      // Unauthorized override: keep what was copied while it was authorized, add nothing new.
      const frozen=!meetingRow&&!!linkedMeeting&&state.overrideId!=null;
      const snapshot:CashbookMeetingSnapshot|null=meetingRow?{id:meetingRow.meeting.id,title:meetingRow.meeting.title,area:meetingRow.area.name,date:meetingRow.meeting.startsAt?berlinInputDate(meetingRow.meeting.startsAt).slice(0,10):null}
        :frozen&&state.meeting?.id===state.overrideId?state.meeting:null;
      const files:CashbookFile[]=state.files.filter(f=>!f.obsolete&&["annex_a","annex_b"].includes(f.kind)&&f.sourceCardId===entry.data.cardId);
      // Retroactive annex copies use the book owner's current board + field rights.
      if(source){
        // Archive boundary: an open book never copies from a board of an archived fiscal year, even
        // when its owner (system, admin) may read the archive.
        const archiveAllowed=await isAccountYearArchived(book.accountId,book.year)||!await isFiscalYearArchived(source.board.fiscalYearId);
        if(owner&&archiveAllowed&&await canAccessBoard(asResourceViewer(owner),source.board)){
          const visible=await getVisibleFieldKeys(source.board.id);
          for(const attachment of await db.select().from(attachments).where(and(activeRows.attachments,eq(attachments.cardId,source.card.id)))){
            if(!["annex_a","annex_b"].includes(attachment.kind)||attachment.mime!=="application/pdf"||!isCardAttachmentVisible(attachment,visible))continue;
            if(entry.files.some(f=>!f.obsolete&&f.sourceAttachmentId===attachment.id)||files.some(f=>f.sourceAttachmentId===attachment.id))continue;
            const existing=state.files.find(f=>f.sourceAttachmentId===attachment.id);files.push(existing?{...existing,obsolete:false}:await copyAttachment(book.id,source.card.id,attachment,attachment.kind as "annex_a"|"annex_b"));
          }
        }
      }
      if(frozen)files.push(...state.files.filter(f=>f.kind==="protocol"&&!f.obsolete&&f.sourceMeetingId===state.overrideId));
      else if(snapshot){
        const [protocol]=await db.select().from(meetingResultProtocols).where(eq(meetingResultProtocols.meetingId,snapshot.id)).orderBy(desc(meetingResultProtocols.id)).limit(1);
        if(protocol){const path=`cashbooks/${book.id}/protocols/${snapshot.id}/${protocol.id}/${protocol.sha256}.pdf`;let bytes:Buffer;try{bytes=await readFile(absPath(path));}catch{bytes=await readFile(absPath(protocol.path));}if(digest(bytes)!==protocol.sha256)throw new Error("Die Prüfsumme des Ergebnisprotokolls stimmt nicht überein.");await publishCopy(path,bytes,protocol.sha256);files.push({id:`protocol-${protocol.id}`,kind:"protocol",filename:`${snapshot.date??"Termin-offen"}_${snapshot.title}_Ergebnisprotokoll.pdf`,path,mime:"application/pdf",sha256:protocol.sha256,sourceMeetingId:snapshot.id,sourceProtocolId:protocol.id});}
      }
      if(entry.state==="posted"&&entry.bookingDate){
        const key=`voucher-${digest(JSON.stringify({layout:VOUCHER_LAYOUT,id:entry.id,data:entry.data,date:entry.bookingDate,meeting:snapshot,documents:[...entry.files,...files].filter(f=>!f.obsolete).map(f=>({id:f.id,sha256:f.sha256}))}))}`;
        const existing=state.files.find(f=>f.id===key);
        if(existing)files.push({...existing,obsolete:false});
        else {
          const [creator]=await db.select().from(users).where(eq(users.id,entry.creatorId)),[second]=entry.secondSignerId==null?[]:await db.select().from(users).where(eq(users.id,entry.secondSignerId));
          const [original]=entry.correctsId==null?[]:await db.select().from(cashbookEntries).where(eq(cashbookEntries.id,entry.correctsId));
          const doc=await ReportPdf.create(`Buchungsbeleg ${entry.bookingNumber}`);
          await doc.facts(`Buchungsbeleg ${entry.bookingNumber}`,book.name,[
            ["Buchungstag",entry.bookingDate.split("-").reverse().join(".")],["Betrag",formatCents(entry.data.amount)],["Haushaltstitel",entry.data.budgetTitle],["Antrag / Geschäftsbedarf",entry.data.number],["Kontoinhaber",entry.data.holder],["IBAN",entry.data.iban.replace(/(.{4})(?=.)/g,"$1 ")],["Bank",entry.data.bank],["Verwendungszweck",entry.data.purpose||"-"],
            ["Sitzung",snapshot?`${snapshot.area} / ${snapshot.title}${snapshot.date?` / ${snapshot.date.split("-").reverse().join(".")}`:""}`:"Keine Sitzung verknüpft"],
            ["Buchungsstand",original?`Korrektur zu ${original.bookingNumber}. ${entry.correctionReason}`:"Originalbuchung"],["Angelegt von",creator?.name||creator?.username||"-"],["Angelegt am",formatDateTime(entry.createdAt)],["Anweisung erteilt",entry.authorizedAt?formatDateTime(entry.authorizedAt):"-"],["Erste Unterschrift",entry.firstSignedAt?`${creator?.name||creator?.username} / ${formatDateTime(entry.firstSignedAt)}`:entry.correctsId?"Direkte Korrekturbuchung":"Nicht hinterlegt (Altbestand / Demodaten)"],["Zweite Unterschrift",entry.secondSignedAt?`${second?.name||second?.username||"-"} / ${formatDateTime(entry.secondSignedAt)}`:entry.correctsId?"Direkte Korrekturbuchung":"Nicht hinterlegt (Altbestand / Demodaten)"],
            ["Unterlagen",[...entry.files,...files].filter(f=>!f.obsolete&&f.kind!=="voucher").map(f=>f.filename).join("; ")||"Keine Unterlagen"],
          ],0);
          const bytes=await doc.finish(),sha256=digest(bytes),path=`cashbooks/${book.id}/vouchers/${entry.id}/${key}.pdf`;await publishCopy(path,bytes,sha256);files.push({id:key,kind:"voucher",filename:`${entry.bookingNumber}_Buchungsbeleg.pdf`,path,mime:"application/pdf",sha256});
        }
      }
      await verifyCashbookFiles(files);
      const merged=[...state.files.filter(f=>!files.some(n=>n.id===f.id)).map(f=>({...f,obsolete:true})),...files];
      await db.transaction(async tx=>{
        const [liveBook]=await tx.select().from(cashbooks).where(and(activeRows.cashbooks,eq(cashbooks.id,book.id))).for("share");if(!liveBook)throw new Error("Kassenbuch nicht verfügbar.");
        // The entry may have been carried into another year's book meanwhile (files were copied into this book's area).
        const [liveEntry]=await tx.select().from(cashbookEntries).where(and(eq(cashbookEntries.id,entryId),eq(cashbookEntries.cashbookId,book.id))).for("share");
        if(!liveEntry)throw new Error("Unterlagen wurden zwischenzeitlich geändert. Die Ergänzung wird erneut versucht.");
        const [liveJob]=await tx.select().from(cashbookDocumentJobs).where(eq(cashbookDocumentJobs.entryId,entryId)).for("update");
        const [liveState]=await tx.select().from(cashbookSupplements).where(eq(cashbookSupplements.entryId,entryId)).for("update");
        if(liveJob.revision!==job.revision||liveEntry.revision!==entry.revision||(liveState?.revision??-1)!==state.revision)throw new Error("Unterlagen wurden zwischenzeitlich geändert. Die Ergänzung wird erneut versucht.");
        if(JSON.stringify(merged)!==JSON.stringify(state.files)||JSON.stringify(snapshot)!==JSON.stringify(state.meeting)){
          await tx.insert(cashbookSupplements).values({entryId,meeting:snapshot,files:merged,revision:state.revision+1}).onConflictDoUpdate({target:cashbookSupplements.entryId,set:{meeting:snapshot,files:merged,revision:state.revision+1}});
          const added=files.filter(f=>!state.files.some(old=>old.id===f.id&&!old.obsolete));
          if(added.length)await tx.insert(cashbookActivity).values({cashbookId:book.id,entryId,userId:book.ownerId,type:"documents_added",detail:{comment:"Buchungsunterlagen automatisch ergänzt",files:added.map(f=>({filename:f.filename,sha256:f.sha256}))}});
          for(const file of added)if(entry.state==="posted"&&entry.bookingDate&&entry.correctsId==null)await tx.insert(cashbookSupplementArchives).values({entryId,fileId:file.id}).onConflictDoNothing();
        }
        await tx.update(cashbookDocumentJobs).set({completedRevision:job.revision,lastError:null}).where(eq(cashbookDocumentJobs.entryId,entryId));
      });
    } catch(error) {
      await db.update(cashbookDocumentJobs).set({lastError:documentErrorText(error)}).where(eq(cashbookDocumentJobs.entryId,entryId));
      throw error;
    } finally { await client.query("select pg_advisory_unlock($1,$2)",[0x4344,entryId]); }
  } finally {client.release();}
}
export async function retryCashbookDocuments(){const rows=await db.select({id:cashbookDocumentJobs.entryId}).from(cashbookDocumentJobs).innerJoin(cashbookEntries,eq(cashbookEntries.id,cashbookDocumentJobs.entryId)).where(and(activeRows.cashbookEntries,sql`${cashbookDocumentJobs.completedRevision}<${cashbookDocumentJobs.revision}`)).orderBy(asc(cashbookDocumentJobs.entryId));for(const row of rows)await syncCashbookDocuments(row.id).catch(()=>{});}
export async function syncCardCashbookDocuments(cardId:number){const rows=await db.select({id:cashbookEntries.id}).from(cashbookEntries).where(and(activeRows.cashbookEntries,sql`${cashbookEntries.data}->>'cardId'=${String(cardId)}`));for(const row of rows)await syncCashbookDocuments(row.id).catch(()=>{});}
