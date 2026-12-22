// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { listTemplateOptions } from "@/lib/board-template-options";
import {archivedFiscalYearIds} from "@/lib/archive-access";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import Link from "next/link";
import {asc,eq} from "drizzle-orm";
import {requireAdmin} from "@/lib/auth";
import {db} from "@/lib/db";
import {boards} from "@/lib/db/schema";
import {DeleteConfirm} from "@/components/DeleteConfirm";
import {deleteBoardAdminConfirmedAction} from "@/app/admin/boards/actions";
import {CreateApplicationBoardForm} from "@/components/admin/CreateApplicationBoardForm";
import {listFiscalYears} from "@/lib/fiscal-years";
import {listConvertibleBoards} from "@/lib/board-conversion";
import {ConvertBoardButton} from "@/components/admin/ConvertBoardButton";
export default async function ApplicationBoardsPage(){
 await requireAdmin();
 const archived=await archivedFiscalYearIds();
 // Archivierte Haushaltsjahre stehen ausschließlich im Archiv.
 const rows=(await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.isApplicationBoard,true))).orderBy(asc(boards.name))).filter(board=>board.fiscalYearId==null||!archived.has(board.fiscalYearId));
 const convertible=await listConvertibleBoards();
 return <div className="space-y-6"><div><h2 className="text-xl font-semibold">Antragsboards</h2><p className="mt-1 text-sm text-slate-500">Nur Administrationskonten können Antragsboards erstellen. Freigaben, Spalten und Kartenfelder verwaltest du anschließend in den Boardeinstellungen.</p></div><CreateApplicationBoardForm templates={await listTemplateOptions()} years={(await listFiscalYears()).filter(y=>!y.archivedAt).map(y=>({id:y.id,year:y.year}))}/><section className="space-y-3"><h3 className="font-semibold">Vorhandene Antragsboards ({rows.length})</h3>{rows.map(board=><div key={board.id} className="card flex flex-wrap items-center justify-between gap-3 p-4"><Link className="font-medium text-brand-600" href={`/intern/board/${board.id}`}>{board.name}</Link>{board.closedAt?<span className="text-sm text-muted">Für das Haushaltsjahr gesperrt</span>:board.fiscalYearId!=null?<div className="flex flex-wrap items-center gap-3"><span className="text-sm text-muted">Gehört zu einem Haushaltsjahr (Eigentümer: System)</span><Link className="btn-secondary" href={`/intern/board/${board.id}/einstellungen`}>Einstellungen</Link></div>:<div className="flex flex-wrap items-end gap-3"><Link className="btn-secondary" href={`/intern/board/${board.id}/einstellungen`}>Einstellungen</Link><DeleteConfirm action={deleteBoardAdminConfirmedAction.bind(null,board.id)} confirmName={board.name} compact title={`Antragsboard „${board.name}“ löschen`}/></div>}</div>)}</section>{convertible.length>0&&<section id="umwandeln" className="space-y-3"><div><h3 className="font-semibold">Alte Boards umwandeln ({convertible.length})</h3><p className="mt-1 max-w-3xl text-sm text-slate-500">Diese Boards stammen aus der Zeit vor den Antragsboards. Wandle nur die um, auf denen Finanzanträge liegen. Danach lassen sie sich einem Haushaltsjahr zuordnen, sperren und archivieren, und offene Karten können ins Folgejahr übertragen werden.</p></div>{convertible.map(board=><div key={board.id} className="card flex flex-wrap items-center justify-between gap-3 p-4"><Link className="font-medium text-brand-600" href={`/intern/board/${board.id}`}>{board.name}</Link><ConvertBoardButton boardId={board.id} boardName={board.name}/></div>)}</section>}</div>;
}
