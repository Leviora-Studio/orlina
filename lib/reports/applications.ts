// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and, asc, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { db } from "@/lib/db";
import { cards, attachments, cardBudgetPlans, cardBudgetPositions, type User } from "@/lib/db/schema";
import { getBoardById, canAccessBoard } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { activeRows } from "@/lib/trash-visibility";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { absPath } from "@/lib/attachments";
import { formatCents } from "@/lib/money";
import { ReportPdf } from "./pdf";
import { portalCoverRows } from "@/lib/application-portal/report";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";
import { liveMeetingUser, requireMeeting, visibleTopics } from "@/lib/meetings/access";
import { agendaTopics } from "@/lib/meetings/agenda";
import { currentResultProtocol, protocolBytes } from "@/lib/meetings/result-protocol";
import { getFinanceBoardById, canAccessFinanceBoard } from "@/lib/finance";
import { loadFinanceData } from "@/lib/finance-data";
import { z } from "zod";
export const applicationReportOptionsSchema=z.object({year:z.number().int(),month:z.number().int().nullable(),financeBoardId:z.number().int().positive().nullable(),modules:z.array(z.enum(["applications","protocols"])).min(1).max(2).refine(items=>new Set(items).size===items.length)}).strict();

/** Decodes an uploaded image with a pixel limit and scales it down to A4 print size (~300 dpi) as JPEG. */
export async function reportImage(bytes:Uint8Array,filename:string):Promise<Buffer> {
  const error=new Error(`Die Bilddatei „${filename}“ konnte nicht gelesen werden oder ist zu groß.`);
  // Nur Rasterformate der Upload-Whitelist (PNG/JPEG): kein SVG/PDF/TIFF über libvips-Loader.
  let format:string|undefined;
  try { format=(await sharp(bytes,{limitInputPixels:64_000_000}).metadata()).format; } catch { throw error; }
  if(format!=="png"&&format!=="jpeg")throw error;
  try {
    return await sharp(bytes,{limitInputPixels:64_000_000}).rotate().resize({width:2480,height:3508,fit:"inside",withoutEnlargement:true}).flatten({background:"#ffffff"}).jpeg({quality:85}).toBuffer();
  } catch { throw error; }
}

async function addApplications(report:ReportPdf,user:User,ids:number[]):Promise<Set<number>> {
  const accessedBoards=new Set<number>();
  for(const id of [...new Set(ids)]){
    const [card]=await db.select().from(cards).where(and(activeRows.cards,eq(cards.id,id)));const board=card?await getBoardById(card.boardId):null;
    if(!card||!board||!await canAccessBoard(user,board)){await report.facts("Antrag nicht freigegeben","Zugriffsgrenze",[["Hinweis","Der Quellantrag oder seine Unterlagen sind für dich nicht verfügbar."]]);continue;}
    accessedBoards.add(board.id);
    const visible=await getVisibleFieldKeys(board.id),number=visible.has("number")?card.number??"Ohne Antragsnummer":"Antrag";
    const [plan]=board.isApplicationBoard?await db.select().from(cardBudgetPlans).where(and(activeRows.cardBudgetPlans,eq(cardBudgetPlans.cardId,id))):[];
    const positions=card.budgetMode==="positions"?await db.select().from(cardBudgetPositions).where(and(activeRows.cardBudgetPositions,eq(cardBudgetPositions.cardId,id))):[];
    const amount=plan?plan.allocations.reduce((sum,p)=>sum+p.amount,0):visible.has("approved_amount")?(positions.length?positions.reduce((sum,p)=>sum+(p.approvedAmount??0),0):card.approvedAmount):null;
    const files=(await db.select().from(attachments).where(and(activeRows.attachments,eq(attachments.cardId,id))).orderBy(asc(attachments.id))).filter(file=>["decision","finance_request","annex_a","annex_b","student_card"].includes(file.kind)&&isCardAttachmentVisible(file,visible));
    // Antragsportal: Deckblatt → Antragsbescheid (ungesperrt als Entwurf gekennzeichnet) → eingereichter Antrag.
    const cover=await portalCoverRows(card,visible);
    if(cover){
      await report.facts(`${number} / ${card.title}`,board.name,[...cover,["Unterlagen",files.map(f=>f.kind==="decision"&&!card.lockedAt?`${f.filename} (Entwurf)`:f.filename).join("; ")||"Keine freigegebenen Antragsunterlagen vorhanden"]],1);
    }else await report.facts(`${number} / ${card.title}`,board.name,[
      ["Antragsnummer",number],["Antragsteller",visible.has("applicant")?card.applicant:"Nicht freigegeben"],["Genehmigter / eingeplanter Betrag",amount==null?"Nicht freigegeben":formatCents(amount)],
      ["Beantragter Betrag",visible.has("requested_amount")?formatCents(card.requestedAmount):"Nicht freigegeben"],
      ["Haushaltstitel",plan?plan.allocations.map(p=>`${p.budgetTitle}: ${formatCents(p.amount)}`).join("; "):visible.has("budget_title")?(positions.length?positions.map(p=>p.budgetTitle).filter(Boolean).join(", "):card.budgetTitle)||"-":"Nicht freigegeben"],
      ["Beschlussreferenz",visible.has("decision_ref")?card.decisionRef||"-":"Nicht freigegeben"],
      ["Unterlagen",files.map(f=>f.filename).join("; ")||"Keine freigegebenen Antragsunterlagen vorhanden"],
    ],1);
    const order=["decision","finance_request","annex_a","annex_b","student_card"];
    for(const file of files.sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind)||a.id-b.id)){
      const bytes=await readFile(absPath(file.path));
      // Gesiegelte Antrags-PDFs und Bescheide nur unverändert übernehmen (wie Download und ZIP).
      if(!await verifyStoredApplicationPdf(file.id,bytes))throw new Error(`Die Unterlage „${file.filename}“ ist beschädigt oder wurde verändert und wird nicht exportiert.`);
      if(file.mime==="application/pdf")await report.append(bytes,file.kind==="decision"&&!card.lockedAt?`Antragsbescheid (Entwurf) – ${file.filename}`:file.filename,2);
      else if(file.mime.startsWith("image/"))await report.image(await reportImage(bytes,file.filename),"image/jpeg",file.filename);
      else throw new Error(`Die Unterlage „${file.filename}“ hat ein nicht unterstütztes Dateiformat.`);
    }
  }
  return accessedBoards;
}
async function recheckSourceBoards(live:User,boardIds:ReadonlySet<number>){
  for(const boardId of boardIds){
    const board=await getBoardById(boardId);
    if(!board||!await canAccessBoard(live,board))throw new Error("Kein Zugriff auf mindestens ein Quellantragsboard.");
  }
}
export async function buildMeetingApplications(user:User,id:number,modules:("applications"|"protocols")[]) {
  const meeting=await requireMeeting(user,id);
  const topics=agendaTopics(await visibleTopics(user,id),meeting);
  const topicById=new Map(topics.map(t=>[t.id,t]));
  const includedTopics=topics.filter(t=>t.isFinanceItem&&t.financeCardId!=null&&["scheduled","treated"].includes(t.state)&&(t.parentId==null||["scheduled","treated"].includes(topicById.get(t.parentId)?.state??"")));
  const includedConfidential=modules.includes("applications")&&includedTopics.some(t=>t.confidential||(t.parentId!=null&&topicById.get(t.parentId)?.confidential===true));
  const includedTopicIds=modules.includes("applications")?includedTopics.map(t=>t.id):[];
  const ids=includedTopics.map(t=>t.financeCardId!);
  const report=await ReportPdf.create(`Sitzungsunterlagen ${meeting.title}`);
  report.cover("Finanzanträge und Sitzungsunterlagen",`${meeting.committee} / ${meeting.title}`,[`${ids.length} zugängliche Finanzanträge in Tagesordnungsreihenfolge`,...modules.map((m,i)=>`${i+1}. ${m==="applications"?"Finanzanträge und Anlagen":"Ergebnisprotokoll"}`)]);
  let accessedBoards=new Set<number>();
  for(const section of modules){if(section==="applications"){report.cover("Finanzanträge und Anlagen",meeting.title,["Je Antrag: Deckblatt, Antragsbescheid, Finanzantrag, Anlage A, Anlage B und Studierendenausweis, soweit vorhanden und freigegeben."]);accessedBoards=await addApplications(report,user,ids);if(!ids.length)await report.facts("Keine Finanzanträge",meeting.title,[["Hinweis","In der zugänglichen Tagesordnung sind keine Finanzanträge eingeplant."]]);}else{report.cover("Ergebnisprotokoll",meeting.title);const protocol=await currentResultProtocol(id);if(!protocol)throw new Error("Für diese Sitzung wurde noch kein Ergebnisprotokoll hochgeladen. Wähle nur Finanzanträge oder lade zuerst das Protokoll hoch.");await report.append(await protocolBytes(protocol),protocol.filename,1);}}
  const output=await report.finish();
  // Nach dem langsamen Zusammenstellen mit dem aktuellen Stand der Person erneut prüfen (Sitzung, Vertraulichkeit + Quellboards).
  const live=await liveMeetingUser(user);
  await requireMeeting(live,id,includedConfidential?"manage":"read");
  if(includedTopicIds.length){
    const liveVisibleIds=new Set((await visibleTopics(live,id)).map(t=>t.id));
    if(includedTopicIds.some(tid=>!liveVisibleIds.has(tid))){
      throw new Error("Die Tagesordnung oder Vertraulichkeit dieser Sitzung wurde während des Exports geändert.");
    }
  }
  await recheckSourceBoards(live,accessedBoards);
  return output;
}
export async function buildFinanceApplications(user:User,id:number) {
  const fb=await getFinanceBoardById(id);if(!fb||!await canAccessFinanceBoard(user,fb))throw new Error("Kein Zugriff auf die Finanzübersicht.");
  const data=await loadFinanceData(fb),report=await ReportPdf.create(`Antragsunterlagen ${fb.name}`);
  report.cover("Antragsunterlagen",fb.name,[`${data.cardRows.length} Anträge aus der Antragsübersicht`,"Je Antrag: Deckblatt, Antragsbescheid, Finanzantrag, Anlage A, Anlage B und Studierendenausweis, soweit vorhanden und freigegeben."]);
  report.cover("Finanzanträge und Anlagen",fb.name);
  const accessedBoards=await addApplications(report,user,data.cardRows.map(c=>c.id));if(!data.cardRows.length)await report.facts("Keine Anträge",fb.name,[["Hinweis","In dieser Finanzübersicht sind keine Anträge vorhanden."]]);
  const output=await report.finish();
  const live=await liveMeetingUser(user).catch(()=>null),current=await getFinanceBoardById(id);
  if(!live||!current||!await canAccessFinanceBoard(live,current))throw new Error("Kein Zugriff auf die Finanzübersicht.");
  await recheckSourceBoards(live,accessedBoards);
  return output;
}
