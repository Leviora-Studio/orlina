// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { entryWithDocuments } from "@/lib/cashbook/documents";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {and,asc,eq} from "drizzle-orm";
import {getCurrentUser,reloadLiveUser} from "@/lib/auth";
import {db} from "@/lib/db";
import {cashbookEntries} from "@/lib/db/schema";
import {requireCashbook} from "@/lib/cashbook/access";
import {buildCashbookTable} from "@/lib/cashbook/export";
import {EXPORT_NO_STORE_HEADERS,exportDownload,TABLE_EXPORT_RATE_LIMIT} from "@/lib/export-download";
import {rateLimit} from "@/lib/rate-limit";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers:EXPORT_NO_STORE_HEADERS});
 if(!rateLimit(`table-export:${user.id}`,TABLE_EXPORT_RATE_LIMIT.limit,TABLE_EXPORT_RATE_LIMIT.windowMs))return Response.json({error:"Zu viele Exporte in kurzer Zeit. Bitte kurz warten und erneut versuchen."},{status:429,headers:{...EXPORT_NO_STORE_HEADERS,"Retry-After":"60"}});
 let access;try{access=await requireCashbook(user,Number((await params).id));}catch{return Response.json({error:"Sie haben nicht die nötigen Rechte für dieses Kassenbuch."},{status:403,headers:EXPORT_NO_STORE_HEADERS});}
 if(access.permission==="office")return Response.json({error:"Der vollständige Kassenbuchexport erfordert mindestens lesenden Zugriff. Die Bürozuweisung allein reicht dafür nicht aus."},{status:403,headers:EXPORT_NO_STORE_HEADERS});
 const entries=await db.select().from(cashbookEntries).where(trashAnd(activeRows.cashbookEntries, and(eq(cashbookEntries.cashbookId,access.book.id),eq(cashbookEntries.state,"posted")))).orderBy(asc(cashbookEntries.authorizedAt),asc(cashbookEntries.id));
 const enriched=[];for(const entry of entries)enriched.push(await entryWithDocuments(entry));
 const table=buildCashbookTable(enriched);table.subtitle=access.book.name;
 return exportDownload(request,table,access.book.name,async()=>{
  const live=await reloadLiveUser(user);if(!live)return false;
  try{const fresh=await requireCashbook(live,access.book.id);return fresh.permission!=="office";}catch{return false;}
 });
}
