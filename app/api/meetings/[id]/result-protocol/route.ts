// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireUser } from "@/lib/auth";
import { requireMeeting } from "@/lib/meetings/access";
import { currentResultProtocol, protocolBytes } from "@/lib/meetings/result-protocol";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store","Vary":"Cookie","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff"};
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){try{const meeting=await requireMeeting(await requireUser(),Number((await params).id));const protocol=await currentResultProtocol(meeting.id);if(!protocol)return new Response("Kein Ergebnisprotokoll vorhanden.",{status:404,headers});return new Response(new Uint8Array(await protocolBytes(protocol)),{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":`inline; filename*=UTF-8''${encodeURIComponent(protocol.filename)}`}});}catch{return new Response("Nicht verfügbar.",{status:404,headers});}}
