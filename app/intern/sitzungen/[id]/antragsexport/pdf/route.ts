// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { getCurrentUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { requireMeeting } from "@/lib/meetings/access";
import { applicationReportOptionsSchema, buildMeetingApplications } from "@/lib/reports/applications";
import { pdfResponse } from "@/lib/reports/pdf";
import { reportErrorMessage } from "@/lib/reports/errors";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE, withReportSlot } from "@/lib/reports/limits";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};try{const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers});if(!allowReport(user.id))return Response.json({error:REPORT_RATE_LIMIT_MESSAGE},{status:429,headers:{...headers,"Retry-After":"60"}});let raw:unknown;try{raw=JSON.parse(new URL(request.url).searchParams.get("options")??"null");}catch{raw=null;}const options=applicationReportOptionsSchema.safeParse(raw);if(!options.success)return Response.json({error:"Bitte gültige Reportbereiche auswählen."},{status:400,headers});const id=parseApiId((await params).id);if(id==null||!await requireMeeting(user,id).then(()=>true,()=>false))return Response.json({error:"Export nicht verfügbar."},{status:404,headers});return await withReportSlot(user.id,headers,async()=>pdfResponse(await buildMeetingApplications(user,id,options.data.modules),`Sitzung-${id}-Finanzantraege.pdf`),request.signal);}catch(error){return Response.json({error:reportErrorMessage(error,"Export nicht verfügbar.","meeting-applications-export")},{status:400,headers});}}
