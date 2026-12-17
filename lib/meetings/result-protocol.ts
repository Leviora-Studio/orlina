// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { and, desc, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db } from "@/lib/db";
import { meetings, meetingAreas, meetingResultProtocols, users, type User } from "@/lib/db/schema";
import { saveNamedBuffer, deleteStoredFile, absPath, canonicalUploadName, displayFileName } from "@/lib/attachments";
import { MAX_UPLOAD_BYTES } from "@/lib/constants";
import { activeRows } from "@/lib/trash-visibility";
import { requireMeeting } from "./access";
import { retryCashbookDocuments } from "@/lib/cashbook/documents";

export async function currentResultProtocol(meetingId:number) { const [row]=await db.select().from(meetingResultProtocols).where(eq(meetingResultProtocols.meetingId,meetingId)).orderBy(desc(meetingResultProtocols.id)).limit(1);return row??null; }
export async function protocolBytes(protocol:{path:string;sha256:string}) {const bytes=await readFile(absPath(protocol.path));if(createHash("sha256").update(bytes).digest("hex")!==protocol.sha256)throw new Error("Die Prüfsumme des Ergebnisprotokolls stimmt nicht überein.");return bytes;}
export async function uploadResultProtocol(user:User,meetingId:number,revision:number,file:File) {
  if(!Number.isSafeInteger(revision)||revision<0||revision>2147483647)throw new Error("Die Sitzung wurde geändert. Bitte neu laden.");
  const meeting=await requireMeeting(user,meetingId,"write");
  if(!file.size||file.size>MAX_UPLOAD_BYTES)throw new Error("Bitte ein PDF mit höchstens 25 MB auswählen.");
  const bytes=Buffer.from(await file.arrayBuffer());
  try{const pdf=await PDFDocument.load(bytes);if(pdf.isEncrypted||!pdf.getPageCount())throw new Error();}catch{throw new Error("Bitte ein lesbares, unverschlüsseltes PDF hochladen.");}
  const stored=await saveNamedBuffer(`meetings/${meetingId}/result-protocols`,canonicalUploadName(displayFileName(file.name),"application/pdf"),bytes,"application/pdf");
  try{await db.transaction(async tx=>{
    await tx.select().from(meetingAreas).where(eq(meetingAreas.id,meeting.areaId)).for("share");
    const [live]=await tx.select().from(meetings).where(and(activeRows.meetings,eq(meetings.id,meetingId))).for("update");
    const [actor]=await tx.select().from(users).where(eq(users.id,user.id)).for("share");
    if(!actor?.isActive||actor.isSystem||actor.sessionVersion!==user.sessionVersion)throw new Error("Kein aktiver Schreibzugriff.");await requireMeeting(actor,meetingId,"write",tx);
    if(!live||live.revision!==revision)throw new Error("Die Sitzung wurde geändert. Bitte neu laden.");
    await tx.insert(meetingResultProtocols).values({meetingId,filename:stored.filename,path:stored.relPath,sha256:createHash("sha256").update(bytes).digest("hex"),uploadedBy:user.id});
    await tx.update(meetings).set({revision:revision+1}).where(eq(meetings.id,meetingId));
  });}catch(error){await deleteStoredFile(stored.relPath);throw error;}
  // The insertion queued every linked book atomically; failures are recovered by the worker.
  await retryCashbookDocuments();
}
