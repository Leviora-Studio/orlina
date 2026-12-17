// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { getCurrentUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { contentDisposition } from "@/lib/attachments";
import { liveMeetingUser, requireMeeting } from "@/lib/meetings/access";
import { currentResultProtocol, protocolBytes } from "@/lib/meetings/result-protocol";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","Vary":"Cookie","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){
  const user=await getCurrentUser();if(!user)return new Response("Bitte zuerst anmelden.",{status:401,headers});
  const id=parseApiId((await params).id);if(!id)return new Response("Nicht verfügbar.",{status:404,headers});
  try{const meeting=await requireMeeting(user,id);const protocol=await currentResultProtocol(meeting.id);if(!protocol)return new Response("Kein Ergebnisprotokoll vorhanden.",{status:404,headers});const bytes=await protocolBytes(protocol);
    // Rechte nach dem Lesen erneut prüfen (wie Sitzungsunterlagen): ein inzwischen entzogener Zugriff erhält die Datei nicht.
    await requireMeeting(await liveMeetingUser(user),id);return new Response(new Uint8Array(bytes),{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":contentDisposition(protocol.filename,"inline")}});}catch{return new Response("Nicht verfügbar.",{status:404,headers});}
}
