// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import { ArrowRight, ChevronRight, Clock, CornerLeftUp, EyeOff, Plus } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import Link from "next/link";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { MeetingDocumentLink } from "@/components/meetings/DocumentLink";
import { FileInput } from "@/components/FileInput";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { attachments, cards } from "@/lib/db/schema";
import { parseApiId } from "@/lib/api";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { accessibleMeetings, canManageMeeting, meetingAccessLevel, requireTopic, visibleTopics } from "@/lib/meetings/access";
import { visibleTopicLinks, topicDocuments, visibleMeetingBoards } from "@/lib/meetings/service";
import { financeCandidates } from "@/lib/meetings/finance";
import { projectFinanceTopics } from "@/lib/meetings/finance-projection";
import { agendaTopics } from "@/lib/meetings/agenda";
import { FinanceDetails } from "@/components/meetings/FinanceDetails";
import { topicKinds, topicStates } from "@/lib/meetings/validation";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { MeetingDialog } from "@/components/meetings/Dialog";
import {TopicTransferControl} from "@/components/meetings/TopicTransferControl";
import {TopicTrail} from "@/components/meetings/TopicTrail";
import {personalTopicHistory,topicDestinations} from "@/lib/meetings/history";
import { MAX_LINK_LENGTH } from "@/lib/external-link";
import { TopicFields } from "@/components/meetings/Fields";
import { Select } from "@/components/Select";
import { createTopicAction, saveTopicAction, linkCardAction, documentAction, addLinkAction, confirmedDeleteTopicAction, confirmedRemoveDocumentAction, markFinanceTopicAction, planFinanceCardAction } from "../../actions";
export default async function TopicPage({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser();const id=parseApiId((await params).id);if(!id)notFound();
  const context=await requireTopic(user,id).catch(()=>null);if(!context)notFound();const {meeting}=context;const [topic]=await projectFinanceTopics(user,[context.topic]);
  const manager=meeting?canManageMeeting(user,meeting):true;
  const canTransfer=!meeting || await meetingAccessLevel(user,meeting)==="write";
  const editable=canTransfer && !topic.transferred && (!meeting || meeting.state!=="closed");
  const sessionTopics=meeting?await visibleTopics(user,meeting.id):[];
  const financialRoot=sessionTopics.find(t=>t.isFinanceTopic);
  const numbered=agendaTopics(sessionTopics,meeting??{});
  const number=numbered.find(t=>t.id===id)?.number;
  const candidates=editable&&topic.isFinanceTopic&&["scheduled","treated"].includes(topic.state)?await financeCandidates(user,id):[];
  const children=numbered.filter(t=>t.parentId===id);
  const parent=topic.parentId==null?null:sessionTopics.find(row=>row.id===topic.parentId);
  const parentOptions=meeting?sessionTopics.filter(row=>row.id!==id&&!row.transferred&&row.parentId==null&&(["scheduled","treated"].includes(row.state)||row.id===topic.parentId)).map(row=>({value:String(row.id),label:`Unter-TOP von: ${row.title}`})):undefined;
  const links=await visibleTopicLinks(user,id);const docs=await topicDocuments(user,id);
  const copyOptions=[];const cardOptions=[];const targets=[];
  if(canTransfer&&!topic.isMiscellaneous&&!topic.transferred) {
    for(const m of await accessibleMeetings(user))if(m.id!==meeting?.id&&m.state!=="closed"&&(!meeting||await meetingAccessLevel(user,m)==="write")&&(!topic.confidential||canManageMeeting(user,m)))targets.push({value:String(m.id),label:m.title});
  }
  const trail=meeting?(await topicDestinations(user,[id]))[id]??[]:await personalTopicHistory(user,id);
  if(editable) {
    for(const link of links) {
      const [source]=await db.select({boardId:cards.boardId}).from(cards).where(trashAnd(activeRows.cards, eq(cards.id,link.id)));
      if(!source)continue;
      const board=await getBoardById(source.boardId);
      if(!board||!(await canAccessBoard(user,board,"write")))continue;
      const visible=await getVisibleFieldKeys(board.id);
      const files=await db.select().from(attachments).where(trashAnd(activeRows.attachments, eq(attachments.cardId,link.id)));
      for(const file of files)if(file.kind!=="student_card"&&["application/pdf","image/png","image/jpeg"].includes(file.mime)&&isCardAttachmentVisible(file,visible))copyOptions.push({value:String(file.id),label:`${link.title}: ${file.filename}`});
    }
    if(meeting)for(const board of await visibleMeetingBoards(user,meeting.id)) {
      const rows=await db.select({id:cards.id,title:cards.title}).from(cards).where(trashAnd(activeRows.cards, eq(cards.boardId,board.id))).limit(200);
      for(const row of rows)cardOptions.push({value:String(row.id),label:`${board.name}: ${row.title}`});
    }
  }
  const chip="inline-flex h-6 items-center gap-1 rounded-md bg-neutral-50 px-2 text-xs font-medium text-neutral-700 ring-1 ring-inset ring-neutral-200";
  const red=["deferred","withdrawn"].includes(topic.state);
  const sectionLabel=topic.section==="opening"?"Begrüßung und Regularien":topic.section==="non_public"?"Nicht öffentlich":"Öffentlich";
  const showTransfer=canTransfer&&!topic.isMiscellaneous&&!topic.transferred&&topic.state!=="withdrawn"&&!topic.resolvedAt;
  const canCreateChild=editable&&meeting&&topic.parentId==null&&["scheduled","treated"].includes(topic.state);
  const financeCard=editable&&meeting&&topic.parentId==null&&!topic.isFinanceItem&&!topic.isMiscellaneous;
  return <div className="mx-auto max-w-detail">
    <header className="mb-6 border-b border-subtle pb-5"><Breadcrumbs className="mb-2.5" items={[{label:"Sitzungsbereiche",href:"/intern/sitzungen"},...(meeting?[{label:meeting.title,href:`/intern/sitzungen/${meeting.id}`}]:[{label:"Themenspeicher",href:"/intern/sitzungen"}]),...(parent?[{label:parent.title,href:`/intern/sitzungen/top/${parent.id}`}]:[]),{label:topic.title}]}/>
      <div className="flex flex-col gap-3.5 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0">{parent&&<Link className="mb-1.5 flex w-fit max-w-full items-start gap-1.5 text-small font-medium text-secondary hover:text-primary" href={`/intern/sitzungen/top/${parent.id}`}><Icon icon={CornerLeftUp} size={14} className="mt-0.5 shrink-0"/><span className="min-w-0 [overflow-wrap:anywhere]">Unter-TOP von: {parent.title}</span></Link>}<h1 className="break-words text-2xl font-bold tracking-tight text-primary">{number?`TOP ${number}: `:""}{topic.title}</h1>
        <div aria-hidden="true" className="mt-2 flex flex-wrap items-center gap-1.5"><span className={`inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium ${red?"bg-danger-50 text-red-700":topic.state==="treated"?"bg-success-50 text-success-800":"bg-brand-50 text-brand-800"}`}><span className={`h-1.5 w-1.5 rounded-full ${red?"bg-danger-600":topic.state==="treated"?"bg-success-600":"bg-brand-600"}`} aria-hidden/>{topicStates[topic.state]}</span><span className={chip}>{topicKinds[topic.kind]}</span><span className={chip}><Icon icon={Clock} size={12}/>{topic.durationMinutes} Min.</span>{meeting&&<span className={chip}>{sectionLabel}</span>}{topic.confidential&&<span className="inline-flex h-6 items-center gap-1 rounded-md bg-locked-50 px-2 text-xs font-medium text-locked-800 ring-1 ring-inset ring-locked-200"><Icon icon={EyeOff} size={12}/>Vertraulich</span>}</div><p className="sr-only">{topicKinds[topic.kind]} · {topic.durationMinutes} Min. · {topicStates[topic.state]}{meeting?` · ${sectionLabel}`:""}{topic.confidential?" · Vertraulich":""}</p></div>
        {(editable||showTransfer)&&<div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0 sm:justify-end [&>*]:min-w-fit [&>*]:flex-1 sm:[&>*]:flex-none">{showTransfer&&<TopicTransferControl id={id} targets={targets} personal={!meeting} scheduled={topic.state==="scheduled"}/>}{editable&&<MeetingDialog label="TOP bearbeiten" title="Tagesordnungspunkt bearbeiten"><MeetingActionForm action={saveTopicAction.bind(null,id)}><input type="hidden" name="revision" value={meeting?.revision??0}/><TopicFields planning={!!meeting} topic={context.topic} manage={manager} parentOptions={parentOptions} inheritedConfidential={parent?.confidential}/></MeetingActionForm></MeetingDialog>}</div>}
      </div></header>
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
    <div className="min-w-0 space-y-6">
    {topic.isFinanceItem&&<section className="card space-y-4 p-5"><h2 className="text-base font-semibold text-primary">Finanzantrag</h2><FinanceDetails details={topic.financeDetails}/></section>}
    <section className="card space-y-4 p-5"><h2 className="text-base font-semibold text-primary">Inhalt</h2><div className="space-y-5 break-words text-sm leading-relaxed"><div><h3 className="mb-1.5 text-xs font-medium text-muted">Beschreibung</h3><p className={`whitespace-pre-wrap ${topic.description?"text-primary":"text-muted"}`}>{topic.description||"Keine Beschreibung hinterlegt."}</p></div>{topic.motion&&<div className="rounded-lg border border-subtle bg-neutral-50 p-4"><h3 className="mb-1.5 text-xs font-medium text-muted">Beschlussvorschlag</h3><p className="whitespace-pre-wrap">{topic.motion}</p></div>}{topic.outcome&&<div className="rounded-lg border border-success-200 bg-success-50/60 p-4"><h3 className="mb-1.5 text-xs font-medium text-success-800">Ergebnis</h3><p className="whitespace-pre-wrap">{topic.outcome}</p></div>}</div></section>
    {(!!children.length||canCreateChild)&&<section className="card space-y-3 p-5"><div className="flex items-center gap-2"><h2 className="text-base font-semibold text-primary">Unter-TOPs</h2><span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold tabular-nums text-secondary">{children.length}</span></div>{children.length>0?<ol className="divide-y divide-subtle rounded-xl border border-subtle">{children.map(child=><li key={child.id}><Link className="flex items-center gap-3 break-words px-3 py-2.5 text-sm font-medium text-primary transition-colors duration-fast first:rounded-t-xl last:rounded-b-xl hover:bg-surface-hover hover:text-brand-700" href={`/intern/sitzungen/top/${child.id}`}>TOP {child.number}: {child.title}</Link></li>)}</ol>:<p className="text-sm text-muted">Noch keine Unter-TOPs eingeplant.</p>}
      {canCreateChild&&<details><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden"><span className="sr-only">+ </span><Icon icon={Plus}/>Unter-TOP anlegen</summary><div className="mt-3 rounded-xl border border-subtle bg-sunken/40 p-4"><MeetingActionForm action={createTopicAction} submit="Unter-TOP anlegen"><input type="hidden" name="meetingId" value={meeting.id}/><input type="hidden" name="parentId" value={id}/><TopicFields manage={manager} editableState={false}/></MeetingActionForm></div></details>}</section>}
    {financeCard&&<section className="card space-y-4 p-5"><div><h2 className="text-base font-semibold text-primary">{topic.isFinanceTopic?"Finanzanträge-TOP":"Finanzanträge einplanen"}</h2><p className="mt-1 text-sm text-muted">{topic.isFinanceTopic?"Plane Karten des im Sitzungsbereich hinterlegten Antragsboards direkt als Unter-TOPs ein.":"Ein Haupt-TOP pro Sitzung kann Karten des verknüpften Antragsboards als Unter-TOPs aufnehmen."}</p></div>
    {(!financialRoot||topic.isFinanceTopic)?<MeetingActionForm action={markFinanceTopicAction.bind(null,id)} compact submit={topic.isFinanceTopic?"Markierung entfernen":"Als Finanzanträge-TOP festlegen"}><input type="hidden" name="revision" value={meeting.revision}/><input type="hidden" name="enabled" value={topic.isFinanceTopic?"":"on"}/></MeetingActionForm>:<Link href={`/intern/sitzungen/top/${financialRoot.id}`} className="break-words text-sm text-brand-700">Zum Finanzanträge-TOP: {financialRoot.title} <Icon icon={ArrowRight} size={14} className="inline align-[-2px]"/></Link>}
    {topic.isFinanceTopic&&<div className="space-y-4 border-t border-subtle pt-4">
    {candidates.length?<MeetingActionForm action={planFinanceCardAction.bind(null,id)} submit="Als Unter-TOP einplanen"><input type="hidden" name="revision" value={meeting.revision}/><div><label className="label">Finanzantrag auswählen</label><Select portal name="cardId" ariaLabel="Finanzantrag auswählen" placeholder="Karte auswählen …" options={candidates.map(c=>({value:String(c.id),label:[c.number,c.title].filter(Boolean).join(" ")}))}/></div><p className="text-xs text-muted">Die Karte wird in die konfigurierte Zielspalte verschoben; das aktive Feld „Geplant für Sitzung“ erhält das Sitzungsdatum.</p></MeetingActionForm>:<p className="rounded-lg bg-neutral-50 p-4 text-sm text-muted">Keine verfügbaren Karten. Prüfe Quellspalten und deine Schreibrechte auf dem Antragsboard. Die Anbindung wird in den Bereichseinstellungen festgelegt.</p>}</div>}
    </section>}
    <section id="unterlagen" className="card scroll-mt-6 space-y-4 p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><h2 className="text-base font-semibold text-primary">Sitzungsunterlagen</h2><span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 text-2xs font-semibold tabular-nums text-secondary">{docs.length}</span></div></div><p className="text-sm text-muted">{docs.length?"PDFs öffnen direkt in der Vorschau, Links in einem neuen Tab. Andere Dateien werden heruntergeladen.":"Noch keine Unterlagen hinterlegt."}</p>
      {docs.length>0&&<div className="divide-y divide-subtle rounded-xl border border-subtle">{docs.map(doc=><div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"><MeetingDocumentLink document={doc}/>{editable&&<DeleteConfirm action={confirmedRemoveDocumentAction.bind(null,doc.id)} buttonLabel={doc.url?"Link entfernen":"Unterlage entfernen"} buttonClassName="btn-danger-outline" title={doc.url?"Link entfernen":"Sitzungsunterlage entfernen"} message={doc.url?"Der Link wird aus den Sitzungsunterlagen entfernt. Die verlinkte Datei selbst bleibt unverändert.":"Die eigenständige Kopie wird endgültig gelöscht; Quelldateien bleiben erhalten."} wordInModal recycleBin={false} compact/>}</div>)}</div>}
      {editable&&<div className="space-y-3"><details><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden"><span className="sr-only">+ </span><Icon icon={Plus}/>Eigene Unterlage hochladen</summary><div className="mt-3 rounded-xl border border-subtle bg-sunken/40 p-4"><MeetingActionForm action={documentAction.bind(null,id)} submit="Unterlage freigeben"><FileInput name="file" accept="application/pdf,image/png,image/jpeg" required className="flex-wrap"/><label className="flex items-start gap-2 text-sm"><input name="confirmDisclosure" type="checkbox" required className="mt-1"/>Ich gebe diese Datei für alle zum TOP berechtigten Sitzungsteilnehmer frei.</label></MeetingActionForm></div></details>
      <details><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden"><span className="sr-only">+ </span><Icon icon={Plus}/>Link hinzufügen</summary><div className="mt-3 rounded-xl border border-subtle bg-sunken/40 p-4"><MeetingActionForm action={addLinkAction.bind(null,id)} submit="Link hinzufügen"><p className="text-sm text-muted">Zum Beispiel der interne Link zu einer Datei in der Nextcloud. Alle, die diesen TOP sehen, sehen auch den Link. Ob sie die Datei öffnen können, entscheidet die Freigabe in der Nextcloud.</p><div className="grid gap-3 sm:grid-cols-2"><label className="block"><span className="label">Bezeichnung</span><input name="label" required maxLength={255} placeholder="z. B. Entwurf Haushaltsplan" className="input"/></label><label className="block"><span className="label">Link</span><input name="url" type="url" required maxLength={MAX_LINK_LENGTH} pattern="[Hh][Tt][Tt][Pp][Ss]?://.+" title="Ein vollständiger Link, der mit https:// beginnt" placeholder="https://cloud.example.org/f/12345" className="input"/></label></div></MeetingActionForm></div></details>
      {copyOptions.length>0&&<details><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden"><Icon icon={Plus}/>Dateikopie aus einer verknüpften Karte freigeben</summary><div className="mt-3 rounded-xl border border-subtle bg-sunken/40 p-4"><MeetingActionForm action={documentAction.bind(null,id)} submit="Eigenständige Kopie freigeben"><div><label className="label">Quelldatei</label><Select portal name="attachmentId" ariaLabel="Quelldatei" options={copyOptions} searchable/></div><label className="flex items-start gap-2 text-sm"><input name="confirmDisclosure" type="checkbox" required className="mt-1"/>Diese Kopie dürfen alle zum TOP berechtigten Sitzungsteilnehmer lesen. Der Board-Zugriff begrenzt die Kopie anschließend nicht mehr.</label></MeetingActionForm></div></details>}</div>}
    </section>
    {!topic.isFinanceItem&&!topic.isFinanceTopic&&(editable||links.length>0)&&<details className="card group/links p-5" open={links.length>0}><summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={16} className="text-muted transition-transform duration-fast group-open/links:rotate-90"/><span className="text-base font-semibold text-primary">Kartenverknüpfungen</span><span className="text-sm font-normal text-muted">{links.length} verknüpft</span></summary><div className="mt-4 space-y-4"><p className="text-sm text-muted">Karten erscheinen hier nur mit deinem aktuellen Board-Zugriff. Die Sitzung vergibt keine Board-Rechte. Verknüpfte Inhalte werden nicht in Tagesordnungs-PDFs übernommen.</p>
      {links.length>0&&<div className="divide-y divide-subtle rounded-xl border border-subtle">{links.map(link=><div key={link.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"><div className="min-w-0"><Link href={`/intern/card/${link.id}`} className="break-words text-sm font-medium text-brand-700 hover:underline">{link.title}</Link><p className="text-xs text-muted">{link.boardName}</p></div>{editable&&<MeetingActionForm action={linkCardAction.bind(null,id)} compact submit="Verknüpfung entfernen"><input type="hidden" name="cardId" value={link.id}/><input type="hidden" name="remove" value="on"/></MeetingActionForm>}</div>)}</div>}
      {editable&&<><MeetingActionForm action={linkCardAction.bind(null,id)} submit="Karte verknüpfen">{cardOptions.length>0?<div><label className="label">Karte aus angebundenen Boards</label><Select portal name="cardId" ariaLabel="Karte aus angebundenen Boards" options={cardOptions} searchable/></div>:<label className="block"><span className="label">Karten-ID</span><input name="cardId" type="number" className="input" min={1} required/><span className="mt-1 block text-xs text-muted">Die Zahl aus /intern/card/123. Nur mit bestehendem Board-Zugriff möglich.</span></label>}</MeetingActionForm>{cardOptions.length>0&&<details><summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-link hover:text-link-hover [&::-webkit-details-marker]:hidden"><Icon icon={Plus}/>Andere Karte über ihre ID verknüpfen</summary><div className="mt-3"><MeetingActionForm action={linkCardAction.bind(null,id)} submit="Karte verknüpfen"><label className="block"><span className="label">Karten-ID</span><input name="cardId" type="number" min={1} className="input" required/></label></MeetingActionForm></div></details>}</>}
    </div></details>}
    </div>
    <aside className="space-y-4 lg:sticky lg:top-6">
      <div className="card divide-y divide-subtle">
        <dl className="space-y-3 p-5 text-sm">{meeting&&<div><dt className="text-xs font-medium text-muted">Sitzung</dt><dd className="mt-0.5 break-words"><Link href={`/intern/sitzungen/${meeting.id}`} className="font-medium text-link hover:underline">{meeting.title}</Link></dd></div>}{!meeting&&<div><dt className="text-xs font-medium text-muted">Ablage</dt><dd className="mt-0.5 text-primary">Persönlicher Themenspeicher</dd></div>}<div><dt className="text-xs font-medium text-muted">Vortrag / Verantwortlich</dt><dd className="mt-0.5 break-words text-primary">{topic.presenter||<span className="text-muted">Nicht festgelegt</span>}</dd></div>{meeting&&<div><dt className="text-xs font-medium text-muted">Tagesordnungsbereich</dt><dd className="mt-0.5 text-primary">{sectionLabel}</dd></div>}</dl>
        {!!trail.length&&<section className="space-y-3 p-5"><h2 className="text-base font-semibold text-primary">Verlauf</h2><TopicTrail entries={trail} personal={!meeting}/></section>}
        {editable&&<section className="space-y-3 p-5"><div><h2 className="text-sm font-semibold text-danger-800">Gefahrenzone</h2><p className="mt-0.5 text-small text-muted">Das Löschen muss im folgenden Dialog bestätigt werden.</p></div><DeleteConfirm action={confirmedDeleteTopicAction.bind(null,id)} buttonLabel={meeting?"TOP löschen":"Thema löschen"} buttonClassName="btn-danger-outline" title={meeting?"TOP löschen":"Thema löschen"} message={meeting?"Der TOP und seine Sitzungsunterlagen werden endgültig gelöscht. Eventuelle Unter-TOPs bleiben mit ihren Unterlagen als eigenständige TOPs erhalten.":"Dein Thema, seine Unterlagen und der persönliche Verlauf werden endgültig aus deinem Themenspeicher gelöscht. Bereits vorgeschlagene oder eingeplante TOPs in Sitzungen bleiben mit ihren Unterlagen erhalten."} wordInModal/></section>}
      </div>
    </aside>
    </div>
  </div>;
}
