// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { getCurrentUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { canAccessFinanceBoard, getFinanceBoardById } from "@/lib/finance";
import { buildFinanceApplications } from "@/lib/reports/applications";
import { pdfResponse } from "@/lib/reports/pdf";
import { reportErrorMessage } from "@/lib/reports/errors";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE, withReportSlot } from "@/lib/reports/limits";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};try{const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers});if(!allowReport(user.id))return Response.json({error:REPORT_RATE_LIMIT_MESSAGE},{status:429,headers:{...headers,"Retry-After":"60"}});const id=parseApiId((await params).id);const fb=id==null?null:await getFinanceBoardById(id);if(id==null||!fb||!await canAccessFinanceBoard(user,fb))return Response.json({error:"Export nicht verfügbar."},{status:404,headers});return await withReportSlot(user.id,headers,async()=>pdfResponse(await buildFinanceApplications(user,id),`Finanzen-${id}-Antragsunterlagen.pdf`),request.signal);}catch(error){return Response.json({error:reportErrorMessage(error,"Export nicht verfügbar.","finance-applications-export")},{status:400,headers});}}
