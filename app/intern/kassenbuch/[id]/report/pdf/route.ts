// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireCashbook } from "@/lib/cashbook/access";
import { getCurrentUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { buildCashbookReport } from "@/lib/cashbook/report";
import { reportOptionsSchema } from "@/lib/reports/period";
import { pdfResponse } from "@/lib/reports/pdf";
import { reportErrorMessage } from "@/lib/reports/errors";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE, withReportSlot } from "@/lib/reports/limits";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers});if(!allowReport(user.id))return Response.json({error:REPORT_RATE_LIMIT_MESSAGE},{status:429,headers:{...headers,"Retry-After":"60"}});let options;try{options=reportOptionsSchema.parse(JSON.parse(new URL(request.url).searchParams.get("options")??"null"));}catch{return Response.json({error:"Bitte einen gültigen Zeitraum und Reportbereiche auswählen."},{status:400,headers});}// Rechte vor dem Platz prüfen; fehlende und fremde Kassenbücher (auch reine Bürozuweisung) antworten gleich.
const id=parseApiId((await params).id);const access=id==null?null:await requireCashbook(user,id).catch(()=>null);if(id==null||!access||access.permission==="office")return Response.json({error:"Kassenbuch nicht verfügbar."},{status:404,headers});const {book}=access;try{return await withReportSlot(user.id,headers,async()=>pdfResponse(await buildCashbookReport(user,id,{...options,year:options.year??book.year}),`Kassenbuch-${id}-${book.year}${options.month?`-${String(options.month).padStart(2,"0")}`:""}.pdf`),request.signal);}catch(error){return Response.json({error:reportErrorMessage(error,"Report nicht verfügbar.","cashbook-report")},{status:400,headers});}}
