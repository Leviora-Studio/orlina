// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { ExternalLink } from "lucide-react";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { Icon } from "@/components/ui/Icon";
import { linkHost } from "@/lib/external-link";
export function MeetingDocumentLink({document}:{document:{id:number;filename:string;mime:string|null;url:string|null}}) {
  if(document.url)return <div className="min-w-0"><a className="break-words text-brand-700 [overflow-wrap:anywhere] hover:underline" href={document.url} target="_blank" rel="noopener noreferrer">{document.filename}<Icon icon={ExternalLink} size={14} className="ml-1.5 inline align-[-2px] text-muted"/><span className="sr-only"> (Link, öffnet in neuem Tab)</span></a><p className="text-xs text-muted [overflow-wrap:anywhere]">Link · {linkHost(document.url)}</p></div>;
  const src=`/api/meeting-document/${document.id}`;
  if(document.mime==="application/pdf")return <AttachmentLink id={document.id} filename={document.filename} mime={document.mime} src={src} editable={false} className="break-all text-brand-700 hover:underline"/>;
  return <a className="break-all text-brand-700 hover:underline" href={src} download>{document.filename}</a>;
}
