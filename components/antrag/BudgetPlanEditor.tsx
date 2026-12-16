// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Modal } from "@/components/Modal";
import { BudgetTitleSelect } from "@/components/BudgetTitleSelect";
import type { AccountBudgetCatalogs } from "@/lib/budget-title-catalog";
import { Select } from "@/components/Select";
import { saveBudgetPlanAction } from "@/app/intern/card/[id]/budget-plan-actions";
import { useBudgetPlanWarnings } from "@/components/antrag/BudgetPlanWarningDialog";
import { MAX_BUDGET_POSITIONS } from "@/lib/card-budget";
import { type BudgetPlanAllocation, type BudgetPlanDraft, parseBudgetPlan } from "@/lib/card-budget-plan";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";
import type { AccountOption } from "@/lib/accounts";

export function BudgetPlanEditor({ cardId, initial, revision, readOnly, locked, accounts, defaultAccountId, budgetCatalogs = {}, davonLabels = {}, planYear, approvedTotal = null }: {
  cardId:number; initial:BudgetPlanAllocation[]; revision:number; readOnly:boolean; locked:boolean;
  /** Antragsportal: Summe der genehmigten Beträge; Abweichungen werden rot angezeigt, aber nicht verhindert. */
  approvedTotal?:number|null;
  accounts:AccountOption[]; defaultAccountId:number|null; budgetCatalogs?:AccountBudgetCatalogs;
  davonLabels?:Record<number,string>;
  /** Haushaltsjahr der Einplanung: Jahr der verknüpften Sitzung, sonst Eingangsjahr. */
  planYear?:number;
}) {
  const router=useRouter();
  const draftRows=(items:BudgetPlanAllocation[])=>items.map(row=>({amount:centsToInput(row.amount),budgetTitle:row.budgetTitle,accountId:row.accountId ?? defaultAccountId,davonId:row.davonId ?? null}));
  const [open,setOpen]=useState(false),[rows,setRows]=useState<BudgetPlanDraft[]>(()=>draftRows(initial));
  const [savedRevision,setRevision]=useState(revision),[dirty,setDirty]=useState(false),[saving,setSaving]=useState(false);
  const [message,setMessage]=useState(""),[error,setError]=useState(false),[removeIndex,setRemoveIndex]=useState<number|null>(null);
  const [accountChange,setAccountChange]=useState<{index:number;accountId:number|null}|null>(null);
  const [startCorrection,setStartCorrection]=useState(false),[review,setReview]=useState(false),[reason,setReason]=useState(""),[confirmation,setConfirmation]=useState("");
  const [changes,setChanges]=useState<{label:string;before:string;after:string}[]>([]);
  const inFlight=useRef(false);
  const warningGuard=useBudgetPlanWarnings(cardId);
  useEffect(()=>{if(!dirty&&!saving&&revision>=savedRevision){setRows(initial.map(row=>({amount:centsToInput(row.amount),budgetTitle:row.budgetTitle,accountId:row.accountId??defaultAccountId,davonId:row.davonId??null})));setRevision(revision);}},[initial,revision,dirty,saving,savedRevision,defaultAccountId]);
  useEffect(()=>{const handler=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue="";}};window.addEventListener("beforeunload",handler);return()=>window.removeEventListener("beforeunload",handler);},[dirty]);
  const accountName=(id:number|null|undefined)=>accounts.find(a=>a.id===id)?.name??"Nicht angegeben";
  const davonName=(row:{accountId?:number|null;budgetTitle:string;davonId?:number|null})=>row.davonId==null?"":(budgetCatalogs[String(row.accountId??defaultAccountId)]?.find(o=>o.value===row.budgetTitle)?.davon?.find(d=>d.id===row.davonId)?.label??davonLabels[row.davonId]??"");
  function change(next:BudgetPlanDraft[]){setRows(next);setDirty(true);setMessage("");}
  const addRow=()=>change([...rows,{amount:"",budgetTitle:"",accountId:defaultAccountId,davonId:null}]);
  function begin(){setOpen(true);setMessage("");if(!rows.length)addRow();}
  function preview(){
    try{
      if(!reason.trim())throw new Error("Bitte die Korrektur begründen.");
      const next=parseBudgetPlan(rows);
      if(next.some(row=>!row.accountId))throw new Error("Bitte für jede Zeile ein Konto auswählen.");
      const differences:{label:string;before:string;after:string}[]=[];
      for(let index=0;index<Math.max(initial.length,next.length);index++){
        const before=initial[index],after=next[index];
        for(const key of ["amount","accountId","budgetTitle","davonId"] as const){
          const old=before?.[key],value=after?.[key];
          if((old??null)===(value??null))continue;
          const display=(item:BudgetPlanAllocation|undefined)=>!item?"Keine Zeile":key==="amount"?formatCents(item.amount):key==="accountId"?accountName(item.accountId):key==="davonId"?(davonName(item)||"Ohne davon-Position"):item.budgetTitle;
          differences.push({label:`Zeile ${index+1} · ${key==="amount"?"Betrag":key==="accountId"?"Konto":key==="davonId"?"davon-Position":"Haushaltstitel"}`,before:display(before),after:display(after)});
        }
      }
      if(!differences.length)throw new Error("Bitte mindestens einen Betrag, ein Konto oder einen Haushaltstitel ändern.");
      setChanges(differences);setConfirmation("");setReview(true);setMessage("");setError(false);
    }catch(problem){setError(true);setMessage(problem instanceof Error?problem.message:"Bitte die Eingaben prüfen.");}
  }
  async function save(){
    if(inFlight.current)return;
    inFlight.current=true;setSaving(true);setError(false);setMessage("");
    try{
      const result=await saveBudgetPlanAction(cardId,savedRevision,rows,{confirmAccountChange:true,...(locked?{correction:{reason,confirmation}}:{})});
      if(result.error){setError(true);setMessage(result.error);return;}
      if(result.revision!=null){setRevision(result.revision);setDirty(false);setReview(false);setOpen(false);setReason("");setMessage(locked?"Korrektureintrag gespeichert.":"Einplanung gespeichert.");router.refresh();}
    }catch{setError(true);setMessage("Speichern fehlgeschlagen. Dein Entwurf bleibt erhalten.");}
    finally{inFlight.current=false;setSaving(false);}
  }
  function cancel() {
    if (saving) return;
    setRows(draftRows(initial));setOpen(false);setReview(false);setDirty(false);
    setReason("");setConfirmation("");setMessage("");
  }
  const total = initial.reduce((sum, row) => sum + row.amount, 0);
  function summary(items:BudgetPlanAllocation[], muted=false) {
    return items.length ? <ol className="divide-y divide-subtle rounded-lg border border-subtle">
      {items.map((row,index)=>{const davon=davonName(row);return <li key={index} className={`space-y-2 p-4 ${muted?"bg-sunken":""}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-secondary">Haushaltstitel {row.budgetTitle}{davon?` (${davon})`:""}</span>
          <span className="font-semibold tabular-nums text-primary">{formatCents(row.amount)}</span>
        </div>
        <p className="break-words text-sm text-muted">Konto: {accountName(row.accountId)}</p>
      </li>;})}
    </ol> : <p className="rounded-lg border border-dashed border-subtle p-4 text-sm text-muted">Noch keine Haushaltstitel eingeplant.</p>;
  }
  const draftTotal = rows.reduce((sum, row) => sum + (parseEuroToCents(row.amount) ?? 0), 0);
  const comparison = (planned:number) => approvedTotal == null ? null : <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm"><span className="text-secondary">Genehmigt gesamt: <strong className="tabular-nums text-primary">{formatCents(approvedTotal)}</strong></span><span className={planned !== approvedTotal ? "font-semibold text-red-700" : "text-secondary"}>Eingeplant gesamt: <strong className="tabular-nums">{formatCents(planned)}</strong>{planned !== approvedTotal ? " – weicht vom genehmigten Betrag ab" : ""}</span></p>;
  const editor = <fieldset disabled={saving} className="min-w-0 space-y-4">
    {comparison(draftTotal)}
    {rows.map((row,index)=><div key={index} className="min-w-0 space-y-4 rounded-xl border border-subtle bg-surface p-4 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold">Position {index+1}</h4>
        <button type="button" className="text-sm text-muted hover:text-red-700" aria-label={`Haushaltstitel ${index+1} entfernen`} onClick={()=>setRemoveIndex(index)}>Entfernen</button>
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="min-w-0 text-sm">Betrag (€)<input aria-label={`Betrag Zeile ${index+1}`} className="input mt-1 tabular-nums" inputMode="decimal" value={row.amount} onChange={event=>change(rows.map((r,i)=>i===index?{...r,amount:event.target.value}:r))}/></label>
      <div className="min-w-0"><p className="mb-1 text-sm">Konto</p><Select portal searchable ariaLabel={`Konto Zeile ${index+1}`} value={row.accountId?String(row.accountId):""} options={[{value:"",label:"Bitte Konto auswählen"},...accounts.map(account=>({value:String(account.id),label:account.name}))]} onChange={value=>{const id=value?Number(value):null;if(id!==row.accountId)setAccountChange({index,accountId:id});}}/></div>
        <div className="min-w-0 text-sm sm:col-span-2"><p className="mb-1">Haushaltstitel</p><BudgetTitleSelect ariaLabel={`Haushaltstitel Zeile ${index+1}`} value={row.budgetTitle} preservedValue={initial.some(item=>(item.accountId??defaultAccountId)===row.accountId&&item.budgetTitle===row.budgetTitle)?row.budgetTitle:undefined} davonId={row.davonId ?? null} preservedDavonId={initial.some(item=>(item.accountId??defaultAccountId)===row.accountId&&item.budgetTitle===row.budgetTitle&&item.davonId===row.davonId)?row.davonId??null:null} preservedDavonLabel={row.davonId!=null?davonLabels[row.davonId]:undefined} options={budgetCatalogs[String(row.accountId)]??[]} onChange={value=>change(rows.map((r,i)=>i===index?{...r,budgetTitle:value,davonId:value===r.budgetTitle?r.davonId:null}:r))} onDavonChange={davonId=>change(rows.map((r,i)=>i===index?{...r,davonId}:r))}/></div>
      </div>

    </div>)}
    <button type="button" className="btn-secondary w-full border-dashed" disabled={rows.length>=MAX_BUDGET_POSITIONS} onClick={addRow}>Weiteren Titel hinzufügen</button>
  </fieldset>;
  const actions = <div className="flex flex-wrap justify-end gap-3 border-t border-subtle pt-4">
    <button type="button" disabled={saving} className="btn-secondary" onClick={cancel}>Abbrechen</button>
    <button type="button" disabled={saving||!dirty||warningGuard.checking} className="btn-primary" onClick={()=>locked?preview():void warningGuard.guard(rows,false,()=>void save())}>{warningGuard.checking?"Wird geprüft …":saving?"Wird gespeichert …":locked?"Korrektureintrag prüfen":"Einplanung speichern"}</button>
  </div>;
  return <section className="card space-y-4 p-5" data-live-refresh-managed data-live-refresh-dirty={dirty} data-live-refresh-block={dirty||saving||open}>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-lg font-semibold">Haushaltstitel einplanen</h2>
      {!!initial.length&&<span className="text-sm text-secondary">Gesamt: <strong className="font-semibold tabular-nums text-primary">{formatCents(total)}</strong></span>}
    </div>
    {planYear!=null&&<p className="text-sm text-secondary">Haushaltsjahr {planYear} (Jahr der verknüpften Sitzung, sonst Eingangsjahr). Die Einplanung erscheint in der Finanzübersicht des gewählten Kontos für dieses Jahr.</p>}
    {summary(initial)}
    {!open&&comparison(total)}
    {(!open||locked)&&!readOnly&&<button type="button" className="btn-secondary" onClick={()=>locked?setStartCorrection(true):begin()}>{locked?"Korrektureintrag anlegen":"Haushaltstitel einplanen"}</button>}
    {open&&!readOnly&&!locked&&<div className="space-y-4">{editor}{actions}</div>}
    {message&&!open&&<p role={error?"alert":"status"} className={`whitespace-pre-wrap text-sm ${error?"text-red-700":"text-secondary"}`}>{message}</p>}
    {open&&!locked&&message&&<p role={error?"alert":"status"} className="text-sm text-red-700">{message}</p>}
    <ConfirmDialog open={startCorrection} title="Korrektureintrag anlegen" message="Die Karte bleibt gesperrt. Du kannst ausschließlich die eingeplanten Beträge, Konten und Haushaltstitel korrigieren. Die bisherigen Werte bleiben mit Begründung und Person nachvollziehbar erhalten." confirmLabel="Korrektur vorbereiten" onClose={()=>setStartCorrection(false)} onConfirm={()=>{setStartCorrection(false);begin();}}/>
    <Modal portal manageFocus open={open&&locked&&!readOnly&&!review} onClose={()=>{if(!saving)setOpen(false);}} title="Einplanung korrigieren" maxWidth="max-w-6xl">
      <div className="space-y-6">
        <p className="text-sm leading-relaxed text-secondary">Vergleiche die bisherige Einplanung mit deinen neuen Angaben. Die gesperrte Karte und der bisherige Stand bleiben erhalten. Anschließend prüfst und bestätigst du die Änderungen.</p>
        <div className="grid min-w-0 gap-6 lg:grid-cols-[2fr_3fr]">
          <div className="min-w-0 space-y-3"><div><h3 className="font-semibold">Bisherige Einplanung</h3><p className="mt-1 text-sm text-muted">Unveränderlicher Ausgangsstand · {formatCents(total)}</p></div>{summary(initial,true)}</div>
          <div className="min-w-0 space-y-3"><div><h3 className="font-semibold">Neue Einplanung</h3><p className="mt-1 text-sm text-muted">Beträge, Konten und Titel hier korrigieren.</p></div>{editor}</div>
        </div>
        <label className="block text-sm font-medium">Begründung (Pflichtfeld)<textarea disabled={saving} rows={3} maxLength={4000} className="input mt-2 font-normal" placeholder="Was wird korrigiert und warum?" value={reason} onChange={event=>{setReason(event.target.value);setDirty(true);}}/></label>
        {message&&<p role="alert" className="text-sm text-red-700">{message}</p>}
        {actions}
      </div>
    </Modal>
    <ConfirmDialog open={accountChange!=null} title="Konto ändern" message={`Konto für diese Zeile wirklich von „${accountName(accountChange==null?null:rows[accountChange.index]?.accountId)}“ zu „${accountName(accountChange?.accountId)}“ ändern?`} confirmLabel="Konto wechseln" onClose={()=>setAccountChange(null)} onConfirm={()=>{if(accountChange)change(rows.map((row,index)=>index===accountChange.index?{...row,accountId:accountChange.accountId,budgetTitle:"",davonId:null}:row));setAccountChange(null);}}/>
    <ConfirmDialog open={removeIndex!=null} title="Einplanung entfernen" message="Diese Zeile entfernen? Die Änderung wird erst beim Speichern übernommen." confirmLabel="Entfernen" onClose={()=>setRemoveIndex(null)} onConfirm={()=>{change(rows.filter((_,index)=>index!==removeIndex));setRemoveIndex(null);}}/>
    <Modal portal manageFocus open={review} onClose={()=>{if(!saving)setReview(false);}} title="Korrektureintrag verbindlich bestätigen" maxWidth="max-w-4xl">
      <div className="space-y-5">
        <p className="text-sm text-secondary">Nur die folgenden Angaben ändern sich. Der bisherige Stand bleibt vollständig im Verlauf erhalten.</p>
        <div className="overflow-hidden rounded-lg border border-subtle">
          <div className="hidden grid-cols-3 gap-4 bg-sunken px-4 py-3 text-sm font-semibold sm:grid"><span>Geänderte Angabe</span><span>Vorher</span><span>Nachher</span></div>
          <dl className="divide-y divide-subtle">{changes.map((item,index)=><div key={index} className="grid gap-3 p-4 text-sm sm:grid-cols-3 sm:gap-4"><dt className="font-medium">{item.label}</dt><dd className="min-w-0 break-words text-muted"><span className="mb-1 block text-xs font-medium sm:hidden">Vorher</span>{item.before}</dd><dd className="min-w-0 break-words font-medium text-primary"><span className="mb-1 block text-xs text-muted sm:hidden">Nachher</span>{item.after}</dd></div>)}</dl>
        </div>
        <div className="rounded-lg bg-sunken p-4"><h3 className="text-sm font-semibold">Begründung</h3><p className="mt-1 whitespace-pre-wrap break-words text-sm text-secondary">{reason}</p></div>
        <label className="block text-sm">Zur Bestätigung BESTÄTIGEN eingeben<input disabled={saving} autoComplete="off" className="input mt-2" value={confirmation} onChange={event=>setConfirmation(event.target.value)}/></label>
        {error&&message&&<p role="alert" className="text-sm text-red-700">{message}</p>}
        <div className="flex flex-wrap justify-end gap-3 border-t border-subtle pt-4"><button type="button" className="btn-secondary" disabled={saving} onClick={()=>setReview(false)}>Zurück zur Bearbeitung</button><button className="btn-primary" disabled={saving||warningGuard.checking||confirmation!=="BESTÄTIGEN"} onClick={()=>void warningGuard.guard(rows,false,()=>void save())}>{saving?"Wird gespeichert …":"Korrektureintrag anlegen"}</button></div>
      </div>
    </Modal>
    {warningGuard.dialog}
  </section>;
}
