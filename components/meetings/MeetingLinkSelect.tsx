// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Select } from "@/components/Select";
import { linkCardMeetingAction, setCashbookMeetingAction } from "@/app/intern/sitzungen/document-actions";
export function MeetingLinkSelect({kind,id,revision,currentId,currentLabel,options,canWrite,hasProtocol,legacyDate,embedded}:{kind:"card"|"cashbook";id:number;revision:number;currentId:number|null;currentLabel:string|null;options:{id:number;label:string}[];canWrite:boolean;hasProtocol?:boolean;legacyDate?:string|null;embedded?:boolean}){
 const router=useRouter(),[pending,setPending]=useState(false),[error,setError]=useState("");
 async function save(value:string){if(pending)return;setPending(true);setError("");try{const result=await (kind==="card"?linkCardMeetingAction:setCashbookMeetingAction)(id,value?Number(value):null,revision);if(result.error)setError(result.error);else router.refresh();}catch{setError("Die Sitzung konnte nicht verknüpft werden.");}finally{setPending(false);}}
 const select=canWrite&&<Select searchable portal ariaLabel="Sitzung verknüpfen" disabled={pending} value={currentId?String(currentId):""} onChange={value=>void save(value)} options={[{value:"",label:kind==="cashbook"?"Aus dem Antrag übernehmen":"Keine Sitzung verknüpft"},...options.map(m=>({value:String(m.id),label:m.label}))]}/>;
 const legacyHint=legacyDate?`Bisheriges Sitzungsdatum: ${legacyDate.split("-").reverse().join(".")}. Bitte die passende Sitzung auswählen.`:"";
 // Seitenleiste der Kartendetails: kompakt wie die übrigen Gruppen (Label 12/500
 // muted, Wert 14). Der leere Zustand steht bereits im Auswahlfeld; ein
 // zusätzlicher Hinweis erscheint nur für Lesende oder bei einem Altdatum.
 if(embedded) return <div className="space-y-1.5 p-4" data-live-refresh-managed data-live-refresh-block={pending}>
  <h3 className="text-xs font-medium text-muted">Sitzung</h3>
  {canWrite?select:<p className={currentLabel?"text-sm text-primary":"text-sm text-muted"}>{currentLabel??"Keine Sitzung verknüpft."}</p>}
  {canWrite&&<p className="text-xs leading-relaxed text-muted">{kind==="cashbook"?"Eine manuelle Auswahl hat Vorrang vor der Sitzung am Antrag. Ergebnisprotokolle werden als echte Kopien im Kassenbuch gespeichert.":"Plant den Antrag unter dem Finanzanträge-TOP der gewählten Sitzung ein. Zur Auswahl stehen Sitzungen, die du mindestens lesen darfst."}</p>}
  {!currentLabel&&legacyHint&&<p role="status" className="rounded-md bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800">{legacyHint}</p>}
  {kind==="cashbook"&&canWrite&&!currentLabel&&<p role="status" className="rounded-md bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800">Keine Sitzung verknüpft.</p>}
  {kind==="cashbook"&&currentLabel&&!hasProtocol&&<p role="status" className="rounded-md bg-warning-50 px-2.5 py-1.5 text-xs text-warning-800">Das Ergebnisprotokoll fehlt noch. Sobald es hochgeladen wird, erscheint automatisch eine Kopie an dieser Buchung.</p>}
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
 </div>;
 return <section className="card space-y-3 p-5" data-live-refresh-managed data-live-refresh-block={pending}><h2 className="text-base font-semibold text-primary">Sitzung</h2>{currentLabel&&<p className="text-sm font-medium text-slate-700">{currentLabel}</p>}{select}<p className="text-xs leading-relaxed text-slate-500">{kind==="card"?"Die Auswahl plant den Antrag zugleich unter dem ausdrücklich markierten Finanzanträge-TOP ein. Es werden nur Sitzungen angezeigt, auf die du mindestens lesenden Zugriff hast.":"Eine manuelle Auswahl hat Vorrang vor der Sitzung am Antrag. Ergebnisprotokolle werden als echte Kopien im Kassenbuch gespeichert."}</p>{!currentLabel&&<p role="status" className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">Keine Sitzung verknüpft.{legacyHint?` ${legacyHint}`:""}</p>}{kind==="cashbook"&&currentLabel&&!hasProtocol&&<p role="status" className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">Das Ergebnisprotokoll fehlt noch. Sobald es hochgeladen wird, erscheint automatisch eine Kopie an dieser Buchung.</p>}{error&&<p role="alert" className="text-sm text-red-700">{error}</p>}</section>;
}
