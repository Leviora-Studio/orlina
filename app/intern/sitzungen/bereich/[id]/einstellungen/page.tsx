// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { AutoSettingsLayout } from "@/components/ui/AutoSettingsLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { UsersRound } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import {getVisibleFieldKeys} from "@/lib/board-fields";
import {AreaDefaultTopics} from "@/components/meetings/AreaDefaultTopics";
import {meetingTemplates,visibleDefaultTopics} from "@/lib/meetings/templates";
import { notFound } from "next/navigation";
import { and,asc,eq,inArray,or } from "drizzle-orm";
import { createHash } from "node:crypto";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { meetingAreaAccess,users,groups,boardStatuses } from "@/lib/db/schema";
import { getAccessibleBoards,canManageBoard } from "@/lib/authz";
import { WordTemplateConfiguration } from "@/components/meetings/WordTemplateConfiguration";
import {wordTemplateSettings} from "@/lib/meetings/word";
import { FinanceConfiguration } from "@/components/meetings/FinanceConfiguration";
import { MeetingAreaManagementSettings } from "@/components/meetings/MeetingAreaManagementSettings";
import { getMeetingAreaManagementPeople } from "@/lib/board-management";
import { canManageArea, MeetingError, requireArea } from "@/lib/meetings/access";
import { parseApiId } from "@/lib/api";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { Avatar } from "@/components/Avatar";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { Select } from "@/components/Select";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { deleteMeetingAreaAction,areaGrantAction,saveAreaAction,saveAgendaSettingsAction } from "../../../actions";
export default async function AreaSettings({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser();const id=parseApiId((await params).id);if(!id)notFound();
  const area=await requireArea(user,id,"settings").catch(()=>null);if(!area)notFound();
  const fullManagement=canManageArea(user,area);
  const managementPeople=fullManagement?await getMeetingAreaManagementPeople(id):null;
  let wordInfo=null,wordError="";
  try{wordInfo=await wordTemplateSettings(user,id);}catch(error){wordError=error instanceof MeetingError?error.message:"Die Wordvorlage ist nicht lesbar.";}
  const templates=await meetingTemplates(user);
  const grants=await db.select().from(meetingAreaAccess).where(eq(meetingAreaAccess.areaId,id));
  // Auswahl nur aktive Konten ohne Systemkonto; deaktivierte Personen erscheinen nur, wenn sie bereits eine Freigabe haben.
  const grantedUserIds=grants.flatMap(grant=>grant.userId==null?[]:[grant.userId]);
  const people=await db.select({id:users.id,name:users.username,avatarPath:users.avatarPath,isActive:users.isActive}).from(users).where(and(eq(users.isSystem,false),grantedUserIds.length?or(eq(users.isActive,true),inArray(users.id,grantedUserIds)):eq(users.isActive,true))).orderBy(asc(users.username));
  const viewableAvatars=await viewableAvatarIds(user,grants.flatMap(g=>{const p=people.find(row=>row.id===g.userId);return p?.avatarPath?[p.id]:[];}));
  const groupRows=await db.select().from(groups).where(activeRows.groups).orderBy(asc(groups.name));
  // Nur ein nicht umkehrbarer Schlüssel für das Neuaufbauen der Auswahlfelder, kein Speicherpfad.
  const templateKey=area.wordTemplatePath?createHash("sha256").update(area.wordTemplatePath).digest("hex").slice(0,16):"none";
  const financeBoards=[];
  for(const board of await getAccessibleBoards(user))if(board.inventoryBoardId==null&&await canManageBoard(user,board))financeBoards.push({fields:[...await getVisibleFieldKeys(board.id),...(board.isApplicationBoard?["planned_budget"]:[])],id:board.id,name:board.name,statuses:await db.select({id:boardStatuses.id,name:boardStatuses.name}).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId,board.id))).orderBy(asc(boardStatuses.position),asc(boardStatuses.id))});
  return <div className="mx-auto max-w-settings"><PageHeader sticky breadcrumbs={[{label:"Sitzungsbereiche",href:"/intern/sitzungen"},{label:area.name,href:`/intern/sitzungen/bereich/${id}`},{label:"Einstellungen"}]} title="Bereichseinstellungen" meta={<span>{area.name}</span>}/>
    <AutoSettingsLayout>
    <CollapsibleSection group="Allgemein" title="Allgemein" defaultOpen><MeetingActionForm preserveValues action={saveAreaAction.bind(null,id)}><label className="block"><span className="label">Bezeichnung</span><input name="name" className="input" defaultValue={area.name} maxLength={200} required/></label><label className="block"><span className="label">Beschreibung</span><textarea name="description" className="input" defaultValue={area.description} maxLength={5000}/></label></MeetingActionForm></CollapsibleSection>
    <CollapsibleSection group="Tagesordnung" title="Tagesordnung" defaultOpen><MeetingActionForm preserveValues action={saveAgendaSettingsAction.bind(null,id)}><p className="text-sm text-slate-500">Diese Einstellungen gelten für alle Sitzungen dieses Bereichs. Begrüßung und Regularien werden im öffentlichen Teil weitergezählt. Der nicht öffentliche Teil wird unabhängig nummeriert.</p>{([{name:"publicNumbering",label:"Nummerierung öffentlicher Teil"},{name:"nonPublicNumbering",label:"Nummerierung nicht öffentlicher Teil"}] as const).map(field=><div key={field.name}><label className="label">{field.label}</label><Select portal name={field.name} ariaLabel={field.label} defaultValue={area[field.name]} options={[{value:"arabic",label:"Arabisch (1, 2, 3)"},{value:"roman",label:"Römisch (I, II, III)"}]}/></div>)}<div><label className="label">Reihenfolge der Bereiche</label><Select portal name="firstSection" ariaLabel="Reihenfolge der Bereiche" defaultValue={area.firstSection} options={[{value:"public",label:"Öffentlich vor nicht öffentlich"},{value:"non_public",label:"Nicht öffentlich vor öffentlich"}]}/></div></MeetingActionForm></CollapsibleSection>
    <CollapsibleSection group="Tagesordnung" title="Standard-TOPs" defaultOpen><AreaDefaultTopics areaId={id} revision={area.defaultTopicsRevision} initial={visibleDefaultTopics(area.defaultTopics,fullManagement)} canSetConfidential={fullManagement} includeMiscellaneous={area.includeMiscellaneous} templateId={area.defaultTopicsTemplateId} templates={templates}/></CollapsibleSection>
    <CollapsibleSection group="Integrationen" title="Wordexport" defaultOpen><WordTemplateConfiguration templateKey={templateKey} areaId={id} name={area.wordTemplateName} revision={area.wordTemplateRevision} info={wordInfo} configuration={area.wordConfiguration} error={wordError}/></CollapsibleSection>
    <CollapsibleSection group="Integrationen" title="Finanzanträge" defaultOpen><FinanceConfiguration motionTemplate={area.financeMotionTemplate} areaId={id} boards={financeBoards} boardId={area.financeBoardId} sourceIds={area.financeSourceStatusIds} targetId={area.financeTargetStatusId}/></CollapsibleSection>
    <CollapsibleSection group="Zugriff" title="Freigaben" defaultOpen><p className="mb-3 text-sm text-slate-500">Freigaben gelten für alle bestehenden und zukünftigen Sitzungen dieses Bereichs. Bei mehreren direkten oder Gruppenfreigaben gelten die höchsten Rechte. Eigentümer und Admins behalten volle Rechte. Board-Rechte bleiben getrennt.</p>
      <div className="grid gap-3 sm:grid-cols-2">{(["user","group"] as const).map(subject=><MeetingActionForm preserveValues key={subject} action={areaGrantAction.bind(null,id)} compact submit="+"><input type="hidden" name="subject" value={subject}/><div className="min-w-0 w-full"><label className="label">{subject==="user"?"Nutzer freigeben":"Gruppe freigeben"}</label><Select portal name="subjectId" ariaLabel={subject==="user"?"Nutzer freigeben":"Gruppe freigeben"} searchable searchPlaceholder={subject==="user"?"Nutzer suchen…":"Gruppe suchen…"} placeholder={subject==="user"?"Nutzer…":"Gruppe…"} options={(subject==="user"?people.filter(person=>person.isActive):groupRows).map(row=>({value:String(row.id),label:row.name}))}/></div><div className="w-full"><label className="label">Zugriff</label><Select portal name="accessLevel" ariaLabel={`Zugriff für neue ${subject==="user"?"Personenfreigabe":"Gruppenfreigabe"}`} defaultValue="read" options={ACCESS_LEVEL_OPTIONS}/></div></MeetingActionForm>)}</div>
      <div className="mt-4 space-y-2">{!grants.length&&<p className="text-sm text-slate-500">Noch keine Freigaben (nur Eigentümer &amp; Admins haben Zugriff).</p>}{grants.map(grant=>{const person=people.find(p=>p.id===grant.userId);const name=person?.name??groupRows.find(g=>g.id===grant.groupId)?.name??"Freigabe";return <div key={grant.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"><span className="inline-flex min-w-0 max-w-full items-center gap-2 text-sm"><span className="shrink-0">{person?<Avatar username={name} src={person.avatarPath&&viewableAvatars.has(person.id)?`/api/avatar/${person.id}`:null} size={22}/>:<Icon icon={UsersRound} size={16} className="text-muted" />}</span><span className="min-w-0 break-all">{name}{grant.groupId?" (Gruppe)":""}</span></span>
        <MeetingActionForm preserveValues action={areaGrantAction.bind(null,id)} compact><input type="hidden" name="subject" value={grant.userId?"user":"group"}/><input type="hidden" name="subjectId" value={grant.userId??grant.groupId??""}/><div className="w-full max-w-full sm:w-56"><Select portal name="accessLevel" ariaLabel={`Zugriff für ${name}`} defaultValue={grant.accessLevel} key={`${grant.id}-${grant.accessLevel}`} options={ACCESS_LEVEL_OPTIONS}/></div></MeetingActionForm>
        <MeetingActionForm preserveValues action={areaGrantAction.bind(null,id)} compact submit="Entfernen"><input type="hidden" name="subject" value={grant.userId?"user":"group"}/><input type="hidden" name="subjectId" value={grant.userId??grant.groupId??""}/><input type="hidden" name="accessLevel" value="remove"/></MeetingActionForm>
  </div>;})}</div>
    </CollapsibleSection>
    {managementPeople&&<CollapsibleSection group="Zugriff" title="Verwaltungsrechte vergeben"><MeetingAreaManagementSettings areaId={id} {...managementPeople}/></CollapsibleSection>}
    {fullManagement&&<CollapsibleSection group="Gefahrenzone" tone="danger" title="Sitzungsbereich löschen">
      <DeleteConfirm action={deleteMeetingAreaAction.bind(null,id)} confirmName={area.name} buttonLabel="Sitzungsbereich löschen" title={`Sitzungsbereich „${area.name}“ löschen`}/>
    </CollapsibleSection>}
    </AutoSettingsLayout>
  </div>;
}
