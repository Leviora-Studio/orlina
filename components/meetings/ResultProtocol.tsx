// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState } from "react";
import { FileInput } from "@/components/FileInput";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { uploadResultProtocolAction } from "@/app/intern/sitzungen/document-actions";
export function ResultProtocol({meetingId,revision,canWrite,protocol}:{meetingId:number;revision:number;canWrite:boolean;protocol:{id:number;filename:string}|null}){
  const [state,action,pending]=useActionState(uploadResultProtocolAction.bind(null,meetingId,revision),{} as {error?:string;success?:string});
  return <section className="space-y-3 p-5"><h2 className="text-base font-semibold text-primary">Ergebnisprotokoll</h2>{protocol?<AttachmentLink id={protocol.id} filename={protocol.filename} mime="application/pdf" src={`/api/meetings/${meetingId}/result-protocol`} editable={false}/>:<p className="text-sm text-warning-800">Noch kein Ergebnisprotokoll vorhanden.</p>}{canWrite&&<form action={action} className="space-y-3" data-live-refresh-block={pending}><p className="text-xs leading-relaxed text-muted">Das aktuelle PDF wird in verknüpfte Kassenbücher kopiert. Frühere Versionen bleiben dort nachvollziehbar erhalten. Uploads sind auch nach Sitzungsabschluss möglich.</p><FileInput accept="application/pdf,.pdf" name="file" required className="[&>button]:w-full"/><button disabled={pending} className="btn-secondary w-full">{pending?"Wird gespeichert …":protocol?"Protokoll ersetzen":"Protokoll hochladen"}</button>{state.error&&<p role="alert" className="text-sm text-red-700">{state.error}</p>}{state.success&&<p role="status" className="text-sm text-green-700">{state.success}</p>}</form>}</section>;
}
