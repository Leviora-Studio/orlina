// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { formatDateTime } from "@/lib/dates";
import type { FileAuditView } from "@/lib/file-audit-display";

/** Unveränderliches Dateiprotokoll (nur Anzeige, keine Bearbeitung). */
export function FileAuditList({ entries }: { entries: FileAuditView[] }) {
  if (!entries.length) return <p className="text-sm text-muted">Noch keine Dateiänderungen protokolliert.</p>;
  return <ol className="divide-y divide-subtle">
    {entries.map((entry) => <li key={entry.id} className="py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h4 className="text-sm font-semibold text-primary">{entry.action}{entry.filename ? <span className="font-normal text-secondary">: {entry.filename}</span> : null}{entry.folder && !entry.filename ? <span className="font-normal text-secondary">: {entry.folder}</span> : null}</h4>
        <time dateTime={entry.createdAt.toISOString()} className="shrink-0 text-xs text-muted">{formatDateTime(entry.createdAt, "medium")}</time>
      </div>
      <p className="mt-0.5 text-xs text-muted">{entry.actor}</p>
      {!entry.hidden && entry.filename != null && <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-secondary sm:grid-cols-[auto_1fr]">
        {entry.area && <><dt className="text-muted">Bereich</dt><dd className="break-words">{entry.area}</dd></>}
        {entry.folder && <><dt className="text-muted">Ordner</dt><dd className="break-words">{entry.folder}</dd></>}
        {entry.size && <><dt className="text-muted">Größe</dt><dd>{entry.size}{entry.mime ? ` · ${entry.mime}` : ""}</dd></>}
        <dt className="text-muted">SHA-256</dt><dd className="break-all font-mono">{entry.sha256}</dd>
      </dl>}
      {entry.lines.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-secondary">{entry.lines.map((line, index) => <li key={index} className="break-all">{line}</li>)}</ul>}
    </li>)}
  </ol>;
}

/** Dateiprotokolle endgültig gelöschter Karten bzw. Gegenstände (je Eintrag aufklappbar). */
export function DeletedFileAuditGroups({ groups, emptyText }: { groups: { ref: number | null; label: string; entries: FileAuditView[] }[]; emptyText: string }) {
  if (!groups.length) return <p className="text-sm text-muted">{emptyText}</p>;
  return <div className="space-y-3">
    {groups.map((group) => <details key={String(group.ref)} className="card p-5">
      <summary className="cursor-pointer break-words font-semibold text-primary">{group.label} <span className="font-normal text-muted">({group.entries.length} {group.entries.length === 1 ? "Ereignis" : "Ereignisse"})</span></summary>
      <div className="mt-4"><FileAuditList entries={group.entries} /></div>
    </details>)}
  </div>;
}
