// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PageHeader } from "@/components/ui/PageHeader";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { ChevronRight } from "lucide-react";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { parseApiId } from "@/lib/api";
import { requireMeeting,canManageMeeting,requireArea,canConfigureAreaSettings } from "@/lib/meetings/access";
import { manageSourceBoard, visibleMeetingBoards } from "@/lib/meetings/service";
import { getAccessibleBoards } from "@/lib/authz";
import { Select } from "@/components/Select";
import { MeetingActionForm } from "@/components/meetings/ActionForm";
import { MeetingFields } from "@/components/meetings/Fields";
import { saveMeetingAction, bindBoardAction, confirmedDeleteMeetingAction } from "../../actions";
export default async function MeetingSettingsPage({params}:{params:Promise<{id:string}>}) {
  const user=await requireUser();const id=parseApiId((await params).id);if(!id)notFound();
  const meeting=await requireMeeting(user,id,"write").catch(()=>null);if(!meeting)notFound();
  const owner=canManageMeeting(user,meeting);
  const manager=await canConfigureAreaSettings(user,await requireArea(user,meeting.areaId));
  const linked=await visibleMeetingBoards(user,id);const candidates=[];
  for(const board of await getAccessibleBoards(user)) if(await manageSourceBoard(user,board))candidates.push({value:String(board.id),label:board.name});
  return <div className="mx-auto max-w-5xl">
    <PageHeader breadcrumbs={[{label:"Sitzungsbereiche",href:"/intern/sitzungen"},{label:meeting.committee||"Bereich",href:`/intern/sitzungen/bereich/${meeting.areaId}`},{label:meeting.title,href:`/intern/sitzungen/${id}`},{label:"Einstellungen"}]} title="Sitzungs-Einstellungen" meta={<span className="break-words">{meeting.title}</span>}/>
    <div className="space-y-6">
    <section className="card space-y-4 p-5"><h2 className="text-base font-semibold text-primary">Termin und Rahmen</h2>{meeting.state==="closed"&&!manager?<p className="text-sm text-muted">Die Sitzung ist abgeschlossen. Termin und Rahmen kann nur die Sitzungsverwaltung ändern oder die Sitzung wieder öffnen.</p>:<MeetingActionForm action={saveMeetingAction.bind(null,id)}><MeetingFields meeting={meeting}/></MeetingActionForm>}</section>
    <section className="card p-5"><h2 className="text-base font-semibold text-primary">Freigaben des Sitzungsbereichs</h2><p className="mt-1 text-sm text-muted">Diese Sitzung übernimmt die Freigaben des Bereichs „{meeting.committee}“.</p>{manager&&<Link className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-link hover:underline" href={`/intern/sitzungen/bereich/${meeting.areaId}/einstellungen`}>Bereichsfreigaben verwalten</Link>}</section>
    {manager&&<details className="card group/boards p-5"><summary className="flex cursor-pointer list-none items-center gap-2 text-base font-semibold text-primary [&::-webkit-details-marker]:hidden"><Icon icon={ChevronRight} size={16} className="text-muted transition-transform duration-fast group-open/boards:rotate-90"/>Boards anbinden</summary><div className="mt-4 space-y-4"><p className="text-sm text-muted">Eine Anbindung bietet Karten zur Auswahl an. Sie vergibt keinen Zugriff auf Karten, Anhänge oder Board-Inhalte. Einrichten und Entfernen erfordern Verwaltungsrechte auf beiden Seiten. Angezeigt werden nur Boards, auf die du selbst Zugriff hast.</p>
      {linked.length>0&&<ul className="divide-y divide-subtle rounded-xl border border-subtle">{linked.map(board=><li key={board.id} className="break-words px-3 py-2.5 text-sm font-medium text-primary">{board.name}</li>)}</ul>}
      <MeetingActionForm action={bindBoardAction.bind(null,id)} submit="Board-Anbindung speichern"><div><label className="label">Board</label><Select portal name="boardId" ariaLabel="Board" options={candidates} searchable/></div><label className="flex items-center gap-2 text-sm"><input name="remove" type="checkbox"/>Anbindung entfernen (bestehende Kartenverknüpfungen behalten ihren Zugriffsschutz)</label></MeetingActionForm>
    </div></details>}
    {owner&&<section className="card flex flex-col gap-3 border-danger-200 p-5 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-base font-semibold text-danger-800">Gefahrenzone</h2><p className="mt-0.5 text-small text-muted">Sitzung, TOPs und Unterlagen werden gelöscht. Das Löschen muss im folgenden Dialog bestätigt werden.</p></div><DeleteConfirm action={confirmedDeleteMeetingAction.bind(null,id)} buttonLabel="Sitzung löschen" buttonClassName="btn-danger-outline" title="Sitzung löschen" message="Sitzung, TOPs und Sitzungsunterlagen werden endgültig gelöscht. Verknüpfte Karten bleiben erhalten." wordInModal/></section>}
    </div>
  </div>;
}
