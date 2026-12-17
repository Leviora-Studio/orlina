// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireCashbook } from "@/lib/cashbook/access";
import { getCurrentUser } from "@/lib/auth";
import { buildCashbookReport } from "@/lib/cashbook/report";
import { reportOptionsSchema } from "@/lib/reports/period";
import { pdfResponse } from "@/lib/reports/pdf";
import { reportErrorMessage } from "@/lib/reports/errors";
import { allowReport, REPORT_RATE_LIMIT_MESSAGE, withReportSlot } from "@/lib/reports/limits";
export const dynamic="force-dynamic";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){const headers={"Cache-Control":"private, no-store","Referrer-Policy":"no-referrer"};const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers});if(!allowReport(user.id))return Response.json({error:REPORT_RATE_LIMIT_MESSAGE},{status:429,headers:{...headers,"Retry-After":"60"}});let options;try{options=reportOptionsSchema.parse(JSON.parse(new URL(request.url).searchParams.get("options")??"null"));}catch{return Response.json({error:"Bitte einen gültigen Zeitraum und Reportbereiche auswählen."},{status:400,headers});}try{const id=Number((await params).id),{book}=await requireCashbook(user,id);return await withReportSlot(user.id,headers,async()=>pdfResponse(await buildCashbookReport(user,id,{...options,year:options.year??book.year}),`Kassenbuch-${id}-${book.year}${options.month?`-${String(options.month).padStart(2,"0")}`:""}.pdf`));}catch(error){return Response.json({error:reportErrorMessage(error,"Report nicht verfügbar.","cashbook-report")},{status:400,headers});}}
