// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import {getCurrentUser,resolveSessionUser} from "@/lib/auth";
import {getSession} from "@/lib/auth/session";
import {appChangeSSE,userSseAttemptRejected,userSseQuota} from "@/lib/sse";
export const dynamic="force-dynamic";
export const runtime="nodejs";
export async function GET(request:Request){
 const user=await getCurrentUser();
 if(!user)return new Response("Unauthorized",{status:401,headers:{"Cache-Control":"private, no-store"}});
 const attempts=userSseAttemptRejected(user.id);if(attempts)return attempts;
 const session=await getSession();const response=appChangeSSE(request.signal,async()=>!!await resolveSessionUser(session),userSseQuota(user.id));
 response.headers.set("Cache-Control","private, no-store, no-transform");return response;
}
