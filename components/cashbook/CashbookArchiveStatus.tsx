// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { cashbookArchive,cashbookArchiveJobs,cashbookEntries,cashbookSupplementArchives } from "@/lib/db/schema";
import { formatDateTime } from "@/lib/dates";
/** Render only after the parent page has required access to this posted entry. */
export async function CashbookArchiveStatus({entryId,embedded=false}:{entryId:number;embedded?:boolean}) {
 /* embedded: Gruppe in der Seitenleiste des Vorgangs statt eigener Card. */
 const box=embedded?"space-y-2 p-5":"card space-y-2 p-5", title=embedded?"text-sm font-semibold text-primary":"text-base font-semibold text-primary";
 const [row]=await db.select({archivedAt:cashbookArchiveJobs.archivedAt,path:cashbookArchiveJobs.archivePath,error:cashbookArchiveJobs.lastError,enabled:cashbookArchive.enabled})
  .from(cashbookArchiveJobs).leftJoin(cashbookArchive,eq(cashbookArchive.cashbookId,cashbookArchiveJobs.cashbookId)).where(eq(cashbookArchiveJobs.entryId,entryId));
 const [entry]=await db.select().from(cashbookEntries).where(eq(cashbookEntries.id,entryId));
 if(!entry?.bookingDate)return <section className={box}><h2 className={title}>Buchungsbeleg und Archivierung</h2><p className={embedded?"text-small text-muted":"text-sm text-amber-800"}>Warten auf den Buchungstag. Erst danach werden der Buchungsbeleg erstellt und die optionale Nextcloud-Archivierung gestartet.</p></section>;
 if(!row)return null;
 const pending=await db.select({id:cashbookSupplementArchives.fileId}).from(cashbookSupplementArchives).where(and(eq(cashbookSupplementArchives.entryId,entryId),isNull(cashbookSupplementArchives.archivedAt)));
 return <section className={box}><h2 className={title}>Nextcloud-Archivierung</h2>{row.archivedAt?<><p className="text-sm text-success-800">Ursprüngliche Unterlagen archiviert am {formatDateTime(row.archivedAt)}.</p><p className="break-words text-small text-muted">Archivordner: {row.path}</p>{pending.length>0&&<p className="text-sm text-amber-800">{pending.length} ergänzte Unterlagen warten auf Nacharchivierung.</p>}</>:<><p className="text-sm text-slate-600">{!row.enabled?"Archivierung pausiert. Der Auftrag bleibt gespeichert.":row.error?"Archivierung noch nicht abgeschlossen. Der Auftrag wird automatisch erneut versucht.":"Archivierung vorgemerkt. Die Dateien werden automatisch übertragen."}</p>{row.error&&<p role="alert" className="text-sm text-amber-800">{row.error}</p>}</>}</section>;
}
