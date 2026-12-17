// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { uploadResultProtocol } from "@/lib/meetings/result-protocol";
import { linkCardMeeting } from "@/lib/meetings/card-links";
import { setCashbookMeeting } from "@/lib/cashbook/documents";
import { reportErrorMessage } from "@/lib/reports/errors";
export async function uploadResultProtocolAction(meetingId:number,revision:number,_previous:{error?:string;success?:string},form:FormData) {
  const user=await requireUser();
  if(!rateLimit(`result-protocol-upload:${user.id}`,15,60_000))return {error:"Zu viele Uploads in kurzer Zeit. Bitte einen Moment warten."};
  try{const file=form.get("file");if(!(file instanceof File))throw new Error("Bitte ein PDF auswählen.");await uploadResultProtocol(user,meetingId,revision,file);revalidatePath("/intern/sitzungen","layout");revalidatePath("/intern/kassenbuch","layout");return {success:"Ergebnisprotokoll gespeichert. Verknüpfte Kassenbücher werden automatisch ergänzt."};}catch(error){return {error:reportErrorMessage(error,"Upload fehlgeschlagen.","result-protocol-upload")};}
}
export async function linkCardMeetingAction(cardId:number,meetingId:number|null,revision:number){const user=await requireUser();try{await linkCardMeeting(user,cardId,meetingId,revision);revalidatePath("/intern","layout");return {ok:true};}catch(error){return {error:reportErrorMessage(error,"Verknüpfung fehlgeschlagen.","card-meeting-link")};}}
export async function setCashbookMeetingAction(entryId:number,meetingId:number|null,revision:number){const user=await requireUser();try{await setCashbookMeeting(user,entryId,meetingId,revision);revalidatePath("/intern/kassenbuch","layout");return {ok:true};}catch(error){return {error:reportErrorMessage(error,"Verknüpfung fehlgeschlagen.","cashbook-meeting-link")};}}
