// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {getCurrentUser,reloadLiveUser} from "@/lib/auth";
import {canAccessFinanceBoard,getFinanceBoardById} from "@/lib/finance";
import {loadFinanceData} from "@/lib/finance-data";
import {buildFinanceTable,VIEW_TITLES} from "@/lib/finance-export";
import {EXPORT_NO_STORE_HEADERS,exportDownload,TABLE_EXPORT_RATE_LIMIT} from "@/lib/export-download";
import {rateLimit} from "@/lib/rate-limit";
import {reportErrorMessage} from "@/lib/reports/errors";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 const user=await getCurrentUser();if(!user)return Response.json({error:"Bitte zuerst anmelden."},{status:401,headers:EXPORT_NO_STORE_HEADERS});
 if(!rateLimit(`table-export:${user.id}`,TABLE_EXPORT_RATE_LIMIT.limit,TABLE_EXPORT_RATE_LIMIT.windowMs))return Response.json({error:"Zu viele Exporte in kurzer Zeit. Bitte kurz warten und erneut versuchen."},{status:429,headers:{...EXPORT_NO_STORE_HEADERS,"Retry-After":"60"}});
 const id=Number((await params).id);if(!Number.isSafeInteger(id)||id<1||id>2147483647)return Response.json({error:"Finanzübersicht nicht verfügbar."},{status:404,headers:EXPORT_NO_STORE_HEADERS});
 const board=await getFinanceBoardById(id);if(!board||!await canAccessFinanceBoard(user,board))return Response.json({error:"Finanzübersicht nicht verfügbar."},{status:404,headers:EXPORT_NO_STORE_HEADERS});
 const view=new URL(request.url).searchParams.get("view")??"plan";if(!Object.hasOwn(VIEW_TITLES,view))return Response.json({error:"Ungültige Finanzansicht."},{status:400,headers:EXPORT_NO_STORE_HEADERS});
 let data;try{data=await loadFinanceData(board);}catch(error){return Response.json({error:reportErrorMessage(error,"Export nicht verfügbar.","finance-export")},{status:409,headers:EXPORT_NO_STORE_HEADERS});}
 const table=buildFinanceTable(view,data);
 const accounts=view==="live"||view==="actual"?data.expenseAccountNames:data.accountNames;
 table.subtitle=`${board.name} · ${accounts.length>1?"Konten":"Konto"}: ${accounts.length?accounts.join(", "):"nicht festgelegt"}`;
 if(data.inaccessible.length)table.notes=[...(table.notes??[]),`Datenumfang: ${data.inaccessible.length} Quellboards wegen fehlender Rechte nicht berücksichtigt.`];
 return exportDownload(request,table,`${board.name}_${VIEW_TITLES[view]}`,async()=>{
  const live=await reloadLiveUser(user);if(!live)return false;
  const fresh=await getFinanceBoardById(id);return !!fresh&&await canAccessFinanceBoard(live,fresh);
 });
}
