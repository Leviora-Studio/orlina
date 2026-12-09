// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Modal } from "@/components/Modal";
import { Icon } from "@/components/ui/Icon";
export function MeetingDialog({label,title,children,primary=false,initialOpen=false}:{label:string;title:string;children:React.ReactNode;primary?:boolean;initialOpen?:boolean}) {
  const [open,setOpen]=useState(initialOpen);
  // Ein führendes „+ “ wird als Plus-Icon dargestellt; für Bildschirmleser bleibt es Teil des Namens, damit Öffner und Absende-Button im Dialog unterscheidbar bleiben.
  const plus=label.startsWith("+ ");
  return <><button type="button" className={primary?"btn-primary max-w-full h-auto min-h-9 whitespace-normal py-2":"btn-secondary max-w-full h-auto min-h-9 whitespace-normal py-2"} onClick={()=>setOpen(true)}>{plus&&<><span className="sr-only">+ </span><Icon icon={Plus}/></>}{plus?label.slice(2):label}</button><Modal open={open} onClose={()=>setOpen(false)} title={title} manageFocus portal><div className="space-y-5">{children}</div></Modal></>;
}
