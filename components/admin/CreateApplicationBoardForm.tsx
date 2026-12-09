// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import {useActionState,useMemo,useState} from "react";
import {Select} from "@/components/Select";
import {createApplicationBoardAction} from "@/app/admin/antragsboards/actions";
import {ROLE_LABELS,suggestRole,type TemplateRole} from "@/lib/application-board-role-types";
import type {TemplateOption} from "@/lib/board-template-options";
const slots=[['finance_request','Finanzantrag'],['annex_a','Anlage A'],['annex_b','Anlage B'],['student_card','Studierendenausweis'],['receipts','Quittungen']];
const SINGLE:TemplateRole[]=["rejected","withdrawn","expired","completed","receipt_target","resubmit"];
type Assignment={single:Record<TemplateRole,string>;lock:number[];receipt:number[];amendment:number[]};

/** Vorbelegung: Rollen der Vorlage, sonst Vorschläge anhand der Spaltennamen. */
function initial(template:TemplateOption|undefined):Assignment{
 const columns=template?.columns??[];
 const single=Object.fromEntries(SINGLE.map(role=>{const byRole=columns.findIndex(c=>c.role===role);const byName=columns.findIndex(c=>suggestRole(c.name)===role);const index=byRole>=0?byRole:byName;return [role,index>=0?String(index):""];})) as Record<TemplateRole,string>;
 const flags=(key:"isLockColumn"|"isReceiptTrigger"|"allowsAmendment")=>columns.flatMap((c,i)=>c[key]?[i]:[]);
 const lock=flags("isLockColumn");
 const rejected=single.rejected===""?null:Number(single.rejected);
 return {single,lock:rejected!=null&&!lock.includes(rejected)?[...lock,rejected]:lock,receipt:flags("isReceiptTrigger"),amendment:flags("allowsAmendment")};
}

export function CreateApplicationBoardForm({templates,years=[],fiscalYearId}:{templates:TemplateOption[];years?:{id:number;year:number}[];fiscalYearId?:number}){
 const [state,action,pending]=useActionState(createApplicationBoardAction,{});
 const firstWithColumns=templates.find(t=>t.columns.length)??templates[0];
 const [templateId,setTemplateId]=useState(firstWithColumns?String(firstWithColumns.id):"");
 const template=useMemo(()=>templates.find(t=>String(t.id)===templateId),[templates,templateId]);
 const [assignment,setAssignment]=useState<Assignment>(()=>initial(firstWithColumns));
 const [receipts,setReceipts]=useState(true);
 const chooseTemplate=(value:string)=>{setTemplateId(value);setAssignment(initial(templates.find(t=>String(t.id)===value)));};
 const columns=template?.columns??[];
 const options=[{value:"",label:"Spalte wählen"},...columns.map((c,i)=>({value:String(i),label:c.name}))];
 const toggle=(key:"lock"|"receipt"|"amendment",index:number,on:boolean)=>setAssignment(a=>({...a,[key]:on?[...a[key],index]:a[key].filter(i=>i!==index)}));
 const checks=(key:"lock"|"receipt"|"amendment",label:string,hint:string)=><fieldset><legend className="label">{label}</legend><p className="mb-2 text-xs text-slate-500">{hint}</p><div className="grid gap-2 sm:grid-cols-2">{columns.map((c,i)=><label key={i} className="flex items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm"><input type="checkbox" name={`role_${key}`} value={i} checked={assignment[key].includes(i)} onChange={e=>toggle(key,i,e.target.checked)}/>{c.name}</label>)}</div></fieldset>;
 return <form action={action} noValidate className="card max-w-3xl space-y-5 p-5">
  <h3 className="font-semibold">Antragsboard erstellen</h3>
  <label className="block text-sm">Name<input name="name" className="input mt-1" maxLength={120}/></label>
  {fiscalYearId!=null?<input type="hidden" name="fiscalYearId" value={fiscalYearId}/>:<div><p className="mb-1 text-sm">Haushaltsjahr</p><Select name="fiscalYearId" defaultValue={years[0]?String(years[0].id):""} options={[{value:"",label:"Kein Haushaltsjahr"},...years.map(y=>({value:String(y.id),label:String(y.year)}))]}/><p className="mt-1 text-xs text-slate-500">Einplanungen zählen im Haushaltsjahr des Boards. Konten und Jahresabschluss verwaltest du in der Jahre-Übersicht.</p></div>}
  <label className="block text-sm">Beschreibung (optional)<textarea name="description" className="input mt-1" maxLength={500} rows={2}/></label>
  <div><p className="mb-1 text-sm">Spaltenvorlage</p><Select name="templateId" value={templateId} onChange={chooseTemplate} options={templates.map(t=>({value:String(t.id),label:`${t.name} (${t.columns.length} Spalten)`}))}/></div>
  <fieldset className="space-y-3"><legend className="mb-2 font-medium">Welche Anhangsbereiche werden benötigt?</legend><p className="text-sm text-slate-500">Die Auswahl gilt dauerhaft für dieses Board. Allgemeine Dateien kannst du später in den Kartenfeldern ein- oder ausschalten.</p><div className="grid gap-3 sm:grid-cols-2">{slots.map(([value,label])=><label key={value} className="flex items-center gap-3 rounded-lg border border-slate-200 p-3 text-sm"><input className="h-4 w-4 accent-brand-600" name="attachmentFields" type="checkbox" value={value} defaultChecked onChange={value==="receipts"?e=>setReceipts(e.target.checked):undefined}/>{label}</label>)}</div></fieldset>
  {columns.length>0?<fieldset className="space-y-4 rounded-lg border border-slate-200 p-4"><legend className="px-1 font-medium">Spaltenrollen zuordnen</legend><p className="text-sm text-slate-500">Antragsboards brauchen Pflichtspalten. Die Vorschläge stammen aus der Vorlage bzw. den Spaltennamen. Du kannst sie später in den Board-Einstellungen ändern.</p>
   <div className="grid gap-3 sm:grid-cols-2">{SINGLE.filter(role=>receipts||role!=="receipt_target").map(role=><div key={role}><label className="label">{ROLE_LABELS[role]}{role==="resubmit"?" (optional)":""}</label><Select name={`role_${role}`} value={assignment.single[role]} onChange={value=>setAssignment(a=>({...a,single:{...a.single,[role]:value}}))} options={role==="resubmit"?[{value:"",label:"Keine"},...options.slice(1)]:options}/></div>)}</div>
   {checks("lock","Sperrspalten","Mindestens eine. „Abgelehnt“ muss dazugehören.")}
   {receipts&&checks("receipt","Quittungen einreichbar in","Mindestens eine Spalte, wenn der Quittungsbereich aktiv ist.")}
   {checks("amendment","Änderungseinreichung möglich in (optional)","Hier können Antragstellende eine neue Fassung einreichen. Keine Sperr- oder Abschlussspalten.")}
  </fieldset>:<p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Die gewählte Vorlage hat keine Spalten. Bitte eine Vorlage mit Spalten wählen.</p>}
  {state.error&&<p role="alert" className="text-sm text-red-700">{state.error}</p>}
  <button className="btn-primary" disabled={pending||!columns.length}>{pending?"Wird erstellt …":"Antragsboard erstellen"}</button>
 </form>;
}
