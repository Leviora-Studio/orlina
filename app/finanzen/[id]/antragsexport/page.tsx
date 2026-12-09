// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { BackLink } from "@/components/ui/BackLink";
import { requireFinanceAccess } from "@/lib/finance";
import { ReportBuilder } from "@/components/reports/ReportBuilder";
export default async function FinanceApplicationsPage({params}:{params:Promise<{id:string}>}){const {fb}=await requireFinanceAccess(Number((await params).id));return <div className="mx-auto max-w-7xl space-y-6"><BackLink href={`/finanzen/${fb.id}`}>{fb.name}</BackLink><header><h1 className="text-2xl font-bold">Antragsunterlagen exportieren</h1><p className="mt-3 text-slate-600">Alle Anträge dieser Finanzübersicht mit Einzelübersichten, Deckblättern und PDF-Lesezeichen.</p></header><ReportBuilder endpoint={`/finanzen/${fb.id}/antragsexport/pdf`} initialModules={[{id:"applications",title:"Finanzanträge und Anlagen",description:"Je Antrag Übersicht, Finanzantrag, Anlage A, Anlage B und Studierendenausweis, soweit vorhanden und freigegeben.",selected:true}]}/></div>;}
