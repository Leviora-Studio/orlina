// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { portalCoverRows } from "@/lib/application-portal/report";
import { and, asc, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db } from "@/lib/db";
import { boards, cards, cashbookEntries, cashbookSupplements, financePlanItems, type User } from "@/lib/db/schema";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { liveMeetingUser } from "@/lib/meetings/access";
import { activeRows } from "@/lib/trash-visibility";
import { requireCashbook } from "./access";
import { syncCashbookDocuments } from "./documents";
import { verifyCashbookFiles } from "./source-files";
import { absPath } from "@/lib/attachments";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { canAccessFinanceBoard, getFinanceBoardById } from "@/lib/finance";
import { buildRows } from "@/lib/finance-data";
import { davonLabel, freeAmount, planTitleLabel, summarizeExpenses } from "@/lib/finance-plan";
import { formatCents } from "@/lib/money";
import { ReportPdf } from "@/lib/reports/pdf";
import { selectReportEntries, type ReportOptions } from "@/lib/reports/period";
import { buildCashbookTable } from "./export";
import type { CashbookFile } from "@/lib/cashbook-types";
const names={ledger:"Übersicht der Kassenbucheinträge",titles:"Ausgaben nach Haushaltstitel",budget:"Haushaltsplan und Budgetverbrauch",documents:"Buchungsvorgänge und Belege",protocols:"Ergebnisprotokolle"};
const sumTitles=(entries:{data:{budgetTitle:string;amount:number}}[])=>{const map=new Map<string,number>();for(const e of entries)map.set(e.data.budgetTitle,(map.get(e.data.budgetTitle)??0)+e.data.amount);return map;};
export async function buildCashbookReport(user:User,bookId:number,options:ReportOptions) {
  const {book,permission}=await requireCashbook(user,bookId);if(permission==="office")throw new Error("Der Report benötigt mindestens lesenden Kassenbuchzugriff.");
  if(options.year!=null&&options.year!==book.year)throw new Error(`Dieser Report gehört zum Kassenbuchjahr ${book.year}.`);
  const year=book.year;
  const source=await db.select().from(cashbookEntries).where(and(activeRows.cashbookEntries,eq(cashbookEntries.cashbookId,bookId))).orderBy(asc(cashbookEntries.bookingDate),asc(cashbookEntries.id));
  const period=selectReportEntries(source,year,options.month);
  // Queue retries are file-generation work only, never accounting mutations.
  for(const entry of period.rows)await syncCashbookDocuments(entry.id);
  const supplements=await db.select().from(cashbookSupplements).innerJoin(cashbookEntries,eq(cashbookEntries.id,cashbookSupplements.entryId)).where(and(activeRows.cashbookEntries,eq(cashbookEntries.cashbookId,bookId)));
  const extra=new Map(supplements.map(row=>[row.cashbook_supplements.entryId,row.cashbook_supplements]));
  const report=await ReportPdf.create(`${book.name} / ${period.label}`),amount=period.effective.reduce((s,e)=>s+e.data.amount,0);
  let accessedFinanceBoardId:number|null=null;
  const accessedSourceBoards=new Set<number>();
  report.cover(`${options.month?"Monatsreport":"Jahresreport"} ${period.label}`,book.name,[`${period.rows.length} Buchungsstände | ${formatCents(amount)} effektive Ausgaben`,"Inhaltsübersicht",...options.modules.map((section,i)=>`${String(i+1).padStart(2,"0")}  ${names[section]}`),"Zuordnung nach Buchungstag. Summen verwenden den aktuell gültigen letzten Stand jeder Korrekturkette."]);
  for(const section of options.modules){
    report.cover(names[section],`${book.name} / ${period.label}`,[section==="budget"?`Kumuliert seit 01.01.${year} bis zum Ende des Berichtszeitraums. Aktueller HHP-Ansatz; ausschließlich datierte, verbindliche Buchungen.`:section==="protocols"?"Jedes zugeordnete Ergebnisprotokoll erscheint einmal. Die Sitzung steht auf dem jeweiligen Buchungsbeleg.":section==="documents"?"Je Buchung zuerst der Buchungsbeleg, anschließend ihre Unterlagen. Ergebnisprotokolle stehen im gesonderten, optionalen Reportbereich.":"Originale und Korrekturen bleiben nachvollziehbar. Summen berücksichtigen nur aktuell gültige Buchungsstände."]);
    if(section==="ledger"){
      const entries=period.rows.map(e=>({...e,meeting:extra.get(e.id)?.meeting??null}));const table=buildCashbookTable(entries);const allNumbers=new Map(source.map(e=>[e.id,e.bookingNumber]));for(let index=0;index<entries.length;index++){if(entries[index].correctsId!=null){const row=table.rows[index];if(!Array.isArray(row))row.cells[10]=`Korrektur zu ${allNumbers.get(entries[index].correctsId!)??"unbekannter Buchung"}`;}}table.title=names.ledger;table.subtitle=`${book.name} / ${period.label}`;table.notes=["Alle datierten Original- und Korrekturbuchungen im gewählten Zeitraum. Summen verwenden ausschließlich aktuelle Korrekturstände."];await report.table(table);
      if(period.undated.length){report.bookmark("Hinweis: Buchungstag fehlt",1);await report.table({title:"Buchungstag noch offen",subtitle:options.month?`Im Zeitraum ${period.label} angelegte, weiterhin undatierte Buchungen`:`Alle weiterhin undatierten Buchungen im Kassenbuchjahr ${year}, einschließlich später angelegter Nachträge`,columns:[{header:"Buchungsnummer"},{header:"Antrag / Geschäftsbedarf"},{header:"Angelegt am",date:"datetime"},{header:"Betrag (€)",money:true},{header:"Haushaltstitel"}],rows:period.undated.map(e=>[e.bookingNumber,e.data.number,e.createdAt.toISOString(),e.data.amount/100,e.data.budgetTitle])});}
      else await report.facts("Vollständigkeit der Buchungstage",period.label,[["Hinweis",options.month?"Keine im Berichtszeitraum angelegten, weiterhin undatierten Buchungen vorhanden.":"Keine weiterhin undatierten Buchungen in diesem Kassenbuch vorhanden."]]);
    }
    if(section==="titles"){
      const rows=[...sumTitles(period.effective)].sort((a,b)=>a[0].localeCompare(b[0],"de",{numeric:true}));
      await report.table({title:names.titles,subtitle:period.label,columns:[{header:"Haushaltstitel"},{header:"Ausgaben (€)",money:true},{header:"Anteil an Gesamtausgaben"}],rows:[...rows.map(([title,cents])=>[title,cents/100,`${amount?((cents/amount)*100).toFixed(1).replace(".",","):"0"} %`]),{cells:["Gesamt",amount/100,"100 %"],style:"total"}]});
      report.chart("Verteilung der Ausgaben",`Anteil an ${formatCents(amount)} effektiven Ausgaben im Zeitraum ${period.label}`,rows.map(([label,cents])=>({label:`HT ${label}`,value:cents,display:`${formatCents(cents)} / ${amount?(100*cents/amount).toFixed(1).replace(".",","):"0"} %`})));
    }
    if(section==="budget"){
      const fb=options.financeBoardId?await getFinanceBoardById(options.financeBoardId):null;if(!fb||!await canAccessFinanceBoard(user,fb)||fb.id!==book.financeBoardId&&fb.cashbookId!==book.id&&!(book.accountId!=null&&!fb.legacySources&&fb.accountId===book.accountId&&fb.year===book.year))throw new Error("Bitte eine zugängliche, mit diesem Kassenbuch verbundene Finanzübersicht auswählen.");
      accessedFinanceBoardId=fb.id;
      const plans=await db.select().from(financePlanItems).where(and(activeRows.financePlanItems,eq(financePlanItems.financeBoardId,fb.id),eq(financePlanItems.kind,"expense"))).orderBy(asc(financePlanItems.position),asc(financePlanItems.id));
      const totals=sumTitles(period.cumulative),view=buildRows(plans.filter(p=>p.parentId==null),id=>plans.filter(p=>p.parentId===id),totals);
      // Haushaltstitel mit eingerückten „davon …“-Positionen. davon-Positionen haben keine eigene Titelnummer und
      // damit keine eigenen Ausgaben; nur Altbestände mit bisheriger eigener Nummer zeigen ihre Ausgaben weiter.
      const rows=view.rows.flatMap(top=>[{...top,child:false},...top.children.map(child=>({...child,child:true}))]);
      const label=(p:{haushaltstitel:string;title:string},child:boolean)=>child?`  ${davonLabel(p.title)}${p.haushaltstitel?` (bisherige Titelnummer ${p.haushaltstitel})`:""}`:`${p.haushaltstitel} ${p.title}`;
      // Restbetrag zum Jahresende: zwei zusätzliche Spalten (Ziel, frei verfügbar), sobald ein Titel einen hat.
      const summary=summarizeExpenses(view),showReserve=summary.hasReserve;
      const reserveCells=(p:{planned:number|null;spent:number;reserve?:number|null},title:boolean)=>!showReserve?[]:title?[p.reserve==null?null:p.reserve/100,(()=>{const free=freeAmount(p.planned,p.spent,p.reserve??null);return free==null?null:free/100;})()]:[null,null];
      const cells=(p:{haushaltstitel:string;title:string;planned:number|null;spent:number;ownSpending:boolean;reserve?:number|null},child=false,title=!child)=>!p.ownSpending?[label(p,child),p.planned==null?null:p.planned/100,null,null,...reserveCells(p,false),"-","-"]:([label(p,child),p.planned==null?null:p.planned/100,p.spent/100,p.planned==null?null:(p.planned-p.spent)/100,...reserveCells(p,title),p.planned?`${(100*p.spent/p.planned).toFixed(1).replace(".",",")} %`:p.spent?"Ohne Ansatz":"-",`${Math.round(period.fraction*100)} %`]);
      const budgetNotes=["Nur tatsächliche Kassenbuchausgaben; keine Prognose oder offenen Einplanungen. Zeitanteil ist eine lineare Orientierung, kein verbindlicher Ausgabenplan.",...(showReserve?[`Restbetrag zum Jahresende: Ziel insgesamt ${formatCents(summary.reserveTotal)}, frei verfügbar ${formatCents(summary.freeTotal)} (Ansatz abzüglich Ausgaben und Restbetrag).`]:[]),...(summary.atRisk.length?[`Restbetrag unterschritten: ${summary.atRisk.map(w=>`${planTitleLabel(w)} (Ziel ${formatCents(w.reserve)}, es fehlen ${formatCents(w.shortfall)})`).join("; ")}`]:[])];
      await report.table({title:names.budget,subtitle:`${fb.name} / ${period.label}`,notes:budgetNotes,columns:[{header:"Haushaltstitel / Bezeichnung",width:4},{header:"HHP-Ansatz (€)",money:true},{header:"Gebuchte Ausgaben (€)",money:true},{header:"Verfügbar (€)",money:true},...(showReserve?[{header:"Restbetrag Ziel (€)",money:true},{header:"Frei verfügbar (€)",money:true}]:[]),{header:"Verbraucht"},{header:"Zeitanteil"}],rows:[...rows.map(p=>({cells:cells(p,p.child),style:p.child?"sub" as const:"top" as const})),...view.unmatched.map(p=>({cells:cells({haushaltstitel:p.title,title:"Kein zugeordneter HHP-Ansatz",planned:null,spent:p.spent,ownSpending:true},false,false)}))]});
      report.chart("Budgetverbrauch im Jahresverlauf",`Markierung: ${Math.round(period.fraction*100)} % des Jahres. Ausgaben kumuliert seit Jahresbeginn; Werte über der Markierung sind hervorgehoben.`,rows.filter(p=>p.ownSpending&&p.planned!=null&&p.planned>0).map(p=>({label:p.child?label(p,true).trim():`${p.haushaltstitel} ${p.title}`,value:p.spent/p.planned!,display:`${Math.round(p.spent/p.planned!*100)} % / ${formatCents(p.spent)}`})),period.fraction);
    }
    if(section==="documents"){
      if(!period.rows.length)await report.facts("Keine Buchungsvorgänge",period.label,[["Auswahl","Keine datierten Buchungen im Berichtszeitraum."]]);
      for(const entry of period.rows){report.bookmark(entry.bookingNumber!,1);const files=[...entry.files,...(extra.get(entry.id)?.files??[])].filter(f=>!f.obsolete&&f.kind!=="protocol");const voucher=files.find(f=>f.kind==="voucher");if(!voucher)throw new Error(`Der Buchungsbeleg für ${entry.bookingNumber} konnte noch nicht erstellt werden. Bitte die Unterlagen am Vorgang prüfen.`);const priority=(file:CashbookFile)=>({voucher:0,decision:1,application:2,annex_a:3,annex_b:4,signed:5,prepared:5,form:5,receipt:6,protocol:7}[file.kind]);const sorted=files.sort((a,b)=>priority(a)-priority(b));await verifyCashbookFiles([sorted[0]]);await report.append(await readFile(absPath(sorted[0].path)),sorted[0].filename,2);
        // Antragsportal: Buchungsbeleg → Antragsdeckblatt → Bescheid → Antrag → Quittungen.
        // Live card state only with the report author's own (archive-aware) board read access.
        const [source]=entry.data.cardId!=null?await db.select({card:cards,board:boards}).from(cards).innerJoin(boards,eq(boards.id,cards.boardId)).where(and(activeRows.cards,eq(cards.id,entry.data.cardId))):[];const sourceCard=source&&await canAccessBoard(user,source.board)?source.card:null;const sourceFields=sourceCard?await getVisibleFieldKeys(sourceCard.boardId):null;const cover=sourceCard?await portalCoverRows(sourceCard,sourceFields!):null;if(cover){accessedSourceBoards.add(sourceCard!.boardId);await report.facts(`Antragsdeckblatt ${sourceFields!.has("number")?sourceCard!.number??"":""}`.trim(),entry.bookingNumber!,cover,2);}
        for(const file of sorted.slice(1)){await verifyCashbookFiles([file]);await report.append(await readFile(absPath(file.path)),file.filename,2);}}
    }
    if(section==="protocols"){
      const protocols=new Map<number,CashbookFile>();
      for(const entry of period.rows)for(const file of extra.get(entry.id)?.files??[])if(!file.obsolete&&file.kind==="protocol"&&file.sourceMeetingId!=null){const old=protocols.get(file.sourceMeetingId);if(!old||(file.sourceProtocolId??0)>(old.sourceProtocolId??0))protocols.set(file.sourceMeetingId,file);}
      if(!protocols.size)await report.facts("Keine Ergebnisprotokolle",period.label,[["Hinweis","Für die ausgewählten Buchungen sind noch keine Ergebnisprotokolle vorhanden."]]);
      for(const file of protocols.values()){await verifyCashbookFiles([file]);await report.append(await readFile(absPath(file.path)),file.filename,1);}
      const missing=period.rows.filter(e=>!extra.get(e.id)?.meeting||!extra.get(e.id)?.files.some(f=>f.kind==="protocol"&&!f.obsolete));if(missing.length)await report.facts("Noch offene Sitzungsunterlagen",period.label,missing.map(e=>[e.bookingNumber!,extra.get(e.id)?.meeting?"Ergebnisprotokoll noch nicht vorhanden":"Keine Sitzung verknüpft"]));
    }
  }
  const output=await report.finish();
  // Nach dem langsamen Rendern Konto, Sitzung und alle genutzten Freigaben live neu prüfen.
  const live=await liveMeetingUser(user).catch(()=>{throw new Error("Kein Zugriff auf diesen Report.");});
  const liveAccess=await requireCashbook(live,bookId);
  if(liveAccess.permission==="office")throw new Error("Der Report benötigt mindestens lesenden Kassenbuchzugriff.");
  if(accessedFinanceBoardId!=null){
    const liveFb=await getFinanceBoardById(accessedFinanceBoardId);
    if(!liveFb||!await canAccessFinanceBoard(live,liveFb))throw new Error("Kein Zugriff auf die verknüpfte Finanzübersicht.");
  }
  for(const boardId of accessedSourceBoards){
    const liveBoard=await getBoardById(boardId);
    if(!liveBoard||!await canAccessBoard(live,liveBoard))throw new Error("Kein Zugriff auf mindestens ein Quellantragsboard.");
  }
  return output;
}
