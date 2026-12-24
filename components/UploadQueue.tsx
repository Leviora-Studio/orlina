"use client";

import { useRef, useState } from "react";
import { FileInput } from "@/components/FileInput";
import { CircleAlert, CircleCheck, FileText, Loader2 } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

type Entry = { id: number; file: File; state: "queued" | "uploading" | "success" | "error"; message?: string };

/** Sequential requests preserve per-file limits and avoid burst rate limits.
 * Successful entries are never retried; failed entries keep their original File. */
export function UploadQueue({ upload, label = "Dateien hochladen", onBusy, disabled = false, beforeQueue, accept = "application/pdf,.pdf" }: {
  accept?: string;
  upload: (file: File) => Promise<{ error?: string; success?: string }>;
  /** Wird beim Auswählen aufgerufen, z. B. um je Datei die aktuelle Zusatzauswahl festzuhalten. */
  beforeQueue?: (files: File[]) => void;
  label?: string;
  onBusy?: (busy: boolean) => void;
  disabled?: boolean;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const list = useRef<Entry[]>([]);
  const running = useRef(false);
  const nextId = useRef(0);
  function publish() { setEntries([...list.current]); }
  async function run() {
    if (running.current) return;
    running.current = true;
    onBusy?.(true);
    try {
      for (;;) {
        const entry = list.current.find((e) => e.state === "queued");
        if (!entry) break;
        entry.state = "uploading"; publish();
        try {
          const result = await upload(entry.file);
          entry.state = result.error ? "error" : "success";
          entry.message = result.error ?? result.success ?? "Hochgeladen";
        } catch {
          entry.state = "error";
          entry.message = "Verbindung unterbrochen. Bitte vor einem erneuten Versuch die Dateiliste prüfen.";
        }
        publish();
      }
    } finally { running.current = false; onBusy?.(false); }
  }
  return <div className="space-y-3">
    <FileInput multiple hideStatus label={label} accept={accept} disabled={disabled}
      onFiles={(files) => { beforeQueue?.(files); list.current.push(...files.map((file): Entry => ({ id: nextId.current++, file, state: "queued" }))); publish(); void run(); }} />
    {entries.length > 0 && <ul className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface text-sm" aria-live="polite">
      {entries.map((entry) => <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
        <Icon icon={FileText} className="text-muted" />
        <span className="min-w-0 flex-1 break-all font-medium text-primary">{entry.file.name}</span>
        <span className={entry.state === "error" ? "inline-flex items-center gap-1.5 text-small text-red-700" : entry.state === "success" ? "inline-flex items-center gap-1.5 text-small text-success-700" : "inline-flex items-center gap-1.5 text-small text-muted"}>
          {entry.state === "uploading" ? <Icon icon={Loader2} size={14} className="animate-spin" /> : entry.state === "success" ? <Icon icon={CircleCheck} size={14} /> : entry.state === "error" ? <Icon icon={CircleAlert} size={14} /> : null}
          {entry.state === "queued" ? "Wartet …" : entry.state === "uploading" ? "Wird hochgeladen …" : entry.message}
        </span>
        {entry.state === "error" && <button type="button" disabled={disabled} className="text-small font-medium text-link hover:underline" onClick={() => { entry.state = "queued"; publish(); void run(); }}>Erneut versuchen</button>}
      </li>)}
    </ul>}
  </div>;
}
