// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useEffect, useRef } from "react";
import { Download, Info } from "lucide-react";
import { FileInput } from "@/components/FileInput";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { Badge, CountPill } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { WORKING_FILE_ACCEPT } from "@/lib/cashbook/working-file-types";
import { addWorkingFileAction, removeWorkingFileAction, type CashbookActionState } from "@/app/intern/kassenbuch/actions";

export type WorkingFile = { id: number; filename: string; size: number; uploadedAt: string; uploader: string | null; canRemove: boolean };

const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
const date = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });

/**
 * Bearbeitungshilfen eines Vorgangs: inoffizielle Arbeitsdateien (z. B. eine
 * Berechnung), bewusst getrennt von den offiziellen Unterlagen.
 */
export function WorkingFiles({ entryId, files, canAdd }: { entryId: number; files: WorkingFile[]; canAdd: boolean }) {
  const [state, action, pending] = useActionState(addWorkingFileAction.bind(null, entryId), {} as CashbookActionState);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state.success) form.current?.reset(); }, [state]);
  if (!canAdd && files.length === 0) return null;
  return <section className="card space-y-4 border-dashed p-5" aria-labelledby="working-files-title">
    <div className="flex flex-wrap items-center gap-2">
      <h2 id="working-files-title" className="text-base font-semibold text-primary">Bearbeitungshilfen</h2>
      <CountPill label={`${files.length} Bearbeitungshilfen`}>{files.length}</CountPill>
      <Badge tone="neutral">Keine offiziellen Unterlagen</Badge>
    </div>
    <p className="flex gap-2 rounded-lg bg-sunken px-3 py-2.5 text-small text-secondary">
      <Icon icon={Info} size={16} className="mt-0.5 shrink-0 text-muted" />
      <span>Interne Arbeitsdateien, damit andere den Vorgang nachvollziehen können, z.&nbsp;B. eine Berechnung als Excel. Sie gehören nicht zu den Unterlagen, haben keine Rechtsgültigkeit und erscheinen weder im ZIP-Download noch in Reports, im Buchungsbeleg oder im Nextcloud-Archiv.</span>
    </p>
    {files.length > 0 && <ul className="divide-y divide-subtle rounded-xl border border-subtle">
      {files.map(file => <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="min-w-0">
          <a href={`/api/cashbook/${entryId}/working-file/${file.id}`} className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-primary [overflow-wrap:anywhere] hover:text-link"><Icon icon={Download} size={14} className="shrink-0 text-muted" />{file.filename}</a>
          <p className="text-xs text-muted">{[file.uploader, date(file.uploadedAt), size(file.size)].filter(Boolean).join(" · ")}</p>
        </div>
        {file.canRemove && <DeleteConfirm action={removeWorkingFileAction.bind(null, entryId, file.id)} wordInModal recycleBin={false} compact buttonLabel="Löschen" buttonClassName="btn-secondary btn-sm" title="Bearbeitungshilfe löschen" message={`„${file.filename}“ wird sofort endgültig gelöscht. Die offiziellen Unterlagen des Vorgangs bleiben unverändert.`} />}
      </li>)}
    </ul>}
    {canAdd && <form ref={form} noValidate action={action} className="space-y-2 rounded-xl border border-dashed border-strong p-3">
      <p className="text-small text-muted">Tabellen, Textdokumente, PDF oder Bilder hochladen.</p>
      <div className={UPLOAD_ROW}><FileInput name="file" required accept={WORKING_FILE_ACCEPT} /><button className="btn-secondary shrink-0" disabled={pending}>{pending ? "Wird hochgeladen …" : "Datei hochladen"}</button></div>
      {state.error && <p role="alert" className="text-sm text-danger-700">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-success-700">{state.success}</p>}
    </form>}
  </section>;
}
