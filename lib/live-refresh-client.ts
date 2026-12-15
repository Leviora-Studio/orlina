// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
let coordinator:((announce?:boolean)=>void)|undefined;
export function registerRefreshCoordinator(callback:(announce?:boolean)=>void){coordinator=callback;return()=>{if(coordinator===callback)coordinator=undefined;};}
export function requestLiveRefresh(fallback:()=>void,announce=false){if(coordinator)coordinator(announce);else fallback();}
