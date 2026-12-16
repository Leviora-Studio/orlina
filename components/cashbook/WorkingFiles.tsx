// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { Download, ExternalLink, FileUp, Info, Link2 } from "lucide-react";
import { FileInput } from "@/components/FileInput";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { Badge, CountPill } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { segmentClass, segmentedGroupClass } from "@/components/ui/Segmented";
import { WORKING_FILE_ACCEPT } from "@/lib/cashbook/working-file-types";
import { addWorkingFileAction, addWorkingLinkAction, removeWorkingFileAction, type CashbookActionState } from "@/app/intern/kassenbuch/actions";

export type WorkingFile = { id: number; filename: string; size: number | null; url: string | null; uploadedAt: string; uploader: string | null; canRemove: boolean };

const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
const host = (url: string) => { try { return new URL(url).host; } catch { return null; } };
const date = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });

/**
 * Bearbeitungshilfen eines Vorgangs: inoffizielle Arbeitsdateien oder Links
 * (z. B. eine Berechnung in der Nextcloud), bewusst getrennt von den offiziellen
 * Unterlagen.
 */
export function WorkingFiles({ entryId, files, canAdd }: { entryId: number; files: WorkingFile[]; canAdd: boolean }) {
  const [mode, setMode] = useState<"file" | "link">("file");
  const [fileState, fileAction, filePending] = useActionState(addWorkingFileAction.bind(null, entryId), {} as CashbookActionState);
  const [linkState, linkAction, linkPending] = useActionState(addWorkingLinkAction.bind(null, entryId), {} as CashbookActionState);
  const fileForm = useRef<HTMLFormElement>(null);
  const linkForm = useRef<HTMLFormElement>(null);
  useEffect(() => { if (fileState.success) fileForm.current?.reset(); }, [fileState]);
  useEffect(() => { if (linkState.success) linkForm.current?.reset(); }, [linkState]);
  const state = mode === "file" ? fileState : linkState;
  if (!canAdd && files.length === 0) return null;
  return <section className="card space-y-4 border-dashed p-5" aria-labelledby="working-files-title">
    <div className="flex flex-wrap items-center gap-2">
      <h2 id="working-files-title" className="text-base font-semibold text-primary">Bearbeitungshilfen</h2>
      <CountPill label={`${files.length} Bearbeitungshilfen`}>{files.length}</CountPill>
      <Badge tone="neutral">Keine offiziellen Unterlagen</Badge>
    </div>
    <p className="flex gap-2 rounded-lg bg-sunken px-3 py-2.5 text-small text-secondary">
      <Icon icon={Info} size={16} className="mt-0.5 shrink-0 text-muted" />
      <span>Interne Arbeitsdateien oder Links, damit andere den Vorgang nachvollziehen können, z.&nbsp;B. eine Berechnung als Excel oder der Link zur Datei in der Nextcloud. Sie gehören nicht zu den Unterlagen, haben keine Rechtsgültigkeit und erscheinen weder im ZIP-Download noch in Reports, im Buchungsbeleg oder im Nextcloud-Archiv.</span>
    </p>
    {files.length > 0 && <ul className="divide-y divide-subtle rounded-xl border border-subtle">
      {files.map(file => <li key={file.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5">
        <div className="min-w-0">
          {file.url
            ? <a href={file.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-primary [overflow-wrap:anywhere] hover:text-link"><Icon icon={ExternalLink} size={14} className="shrink-0 text-muted" />{file.filename}<span className="sr-only"> (Link, öffnet in neuem Tab)</span></a>
            : <a href={`/api/cashbook/${entryId}/working-file/${file.id}`} className="inline-flex min-w-0 items-center gap-1.5 text-sm font-medium text-primary [overflow-wrap:anywhere] hover:text-link"><Icon icon={Download} size={14} className="shrink-0 text-muted" />{file.filename}</a>}
          <p className="text-xs text-muted [overflow-wrap:anywhere]">{[file.url ? `Link · ${host(file.url) ?? ""}` : null, file.uploader, date(file.uploadedAt), file.size != null ? size(file.size) : null].filter(Boolean).join(" · ")}</p>
        </div>
        {file.canRemove && <DeleteConfirm action={removeWorkingFileAction.bind(null, entryId, file.id)} wordInModal recycleBin={false} compact buttonLabel="Löschen" buttonClassName="btn-secondary btn-sm" title="Bearbeitungshilfe löschen" message={file.url ? `Der Link „${file.filename}“ wird aus den Bearbeitungshilfen entfernt. Die verlinkte Datei selbst bleibt unverändert.` : `„${file.filename}“ wird sofort endgültig gelöscht. Die offiziellen Unterlagen des Vorgangs bleiben unverändert.`} />}
      </li>)}
    </ul>}
    {canAdd && <div className="space-y-3 rounded-xl border border-dashed border-strong p-3">
      <div role="group" aria-label="Art der Bearbeitungshilfe" className={segmentedGroupClass}>
        <button type="button" aria-pressed={mode === "file"} className={segmentClass(mode === "file")} onClick={() => setMode("file")}><Icon icon={FileUp} size={14} />Datei hochladen</button>
        <button type="button" aria-pressed={mode === "link"} className={segmentClass(mode === "link")} onClick={() => setMode("link")}><Icon icon={Link2} size={14} />Link angeben</button>
      </div>
      {mode === "file" ? <form ref={fileForm} noValidate action={fileAction} className="space-y-2">
        <p className="text-small text-muted">Tabellen, Textdokumente, PDF oder Bilder hochladen.</p>
        <div className={UPLOAD_ROW}><FileInput name="file" required accept={WORKING_FILE_ACCEPT} /><button className="btn-secondary shrink-0" disabled={filePending}>{filePending ? "Wird hochgeladen …" : "Datei hochladen"}</button></div>
      </form> : <form ref={linkForm} noValidate action={linkAction} className="space-y-3">
        <p className="text-small text-muted">Link zu einer Datei, z.&nbsp;B. der interne Dateilink aus der Nextcloud. Er öffnet sich für alle in einem neuen Tab; ob die Datei sichtbar ist, entscheidet das Ziel (z.&nbsp;B. die Nextcloud-Freigabe).</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm"><span className="font-medium text-primary">Link</span><input name="url" type="url" required inputMode="url" maxLength={2000} placeholder="https://cloud.example.org/f/12345" className="input w-full" /></label>
          <label className="block space-y-1 text-sm"><span className="font-medium text-primary">Bezeichnung <span className="font-normal text-muted">(optional)</span></span><input name="label" maxLength={255} placeholder="z. B. Berechnung Fahrtkosten.xlsx" className="input w-full" /></label>
        </div>
        <button className="btn-secondary" disabled={linkPending}>{linkPending ? "Wird hinzugefügt …" : "Link hinzufügen"}</button>
      </form>}
      {state.error && <p role="alert" className="text-sm text-danger-700">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-success-700">{state.success}</p>}
    </div>}
  </section>;
}
