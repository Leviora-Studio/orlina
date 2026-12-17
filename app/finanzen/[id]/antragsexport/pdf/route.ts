// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { getCurrentUser } from "@/lib/auth";
import { buildFinanceApplications } from "@/lib/reports/applications";
import { pdfResponse } from "@/lib/reports/pdf";
import { reportErrorMessage } from "@/lib/reports/errors";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE, withReportSlot } from "@/lib/reports/limits";
export const dynamic="force-dynamic";
export async function GET(_request:Request,{params}:{params:Promise<{id:string}>}){const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};try{const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers});if(!allowReport(user.id))return Response.json({error:REPORT_RATE_LIMIT_MESSAGE},{status:429,headers:{...headers,"Retry-After":"60"}});const id=Number((await params).id);return await withReportSlot(user.id,headers,async()=>pdfResponse(await buildFinanceApplications(user,id),`Finanzen-${id}-Antragsunterlagen.pdf`));}catch(error){return Response.json({error:reportErrorMessage(error,"Export nicht verfügbar.","finance-applications-export")},{status:400,headers});}}
