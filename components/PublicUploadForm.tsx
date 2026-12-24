"use client";
import { useId, useRef, useState } from "react";
import { clsx } from "clsx";
import { UploadQueue } from "@/components/UploadQueue";
import { usePublicUploads } from "@/components/PublicUploadScope";
import { addPublicFileAction } from "@/app/status/[token]/actions";
import { RECEIPT_ACCEPT } from "@/lib/e-invoice/files";
import type { UploadPurpose } from "@/lib/public-workflow";

/** Kostenposition zur Auswahl beim Quittungsupload (Portal-Anträge). */
export type ReceiptItemOption = { id: number; number: number; label: string; productName: string | null; budgetTitle: string | null };

export function PublicUploadForm({ token, purpose = "general", items = [] }: { token: string; purpose?: UploadPurpose; items?: ReceiptItemOption[] }) {
  const id = useId();
  const scope = usePublicUploads();
  const choose = purpose === "receipt" && items.length > 0;
  const [selected, setSelected] = useState<number[]>(() => items.length === 1 ? [items[0].id] : []);
  // Auswahl je Datei zum Zeitpunkt des Hinzufügens (spätere Änderungen gelten nur für neue Dateien).
  const chosen = useRef(new WeakMap<File, number[]>());
  const toggle = (itemId: number) => setSelected((list) => list.includes(itemId) ? list.filter((entry) => entry !== itemId) : [...list, itemId]);
  const queue = <UploadQueue accept={RECEIPT_ACCEPT} label={purpose === "receipt" ? "Quittungen hochladen" : "Dateien hochladen"}
    disabled={choose && selected.length === 0}
    onBusy={(busy) => scope.change(id, busy)}
    beforeQueue={(files) => { for (const file of files) chosen.current.set(file, selected); }}
    upload={(file) => {
      const data = new FormData(); data.set("file", file); data.set("purpose", purpose);
      for (const itemId of chosen.current.get(file) ?? []) data.append("itemId", String(itemId));
      return addPublicFileAction(token, {}, data);
    }} />;
  if (!choose) return queue;
  return <div className="space-y-3">
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-primary">Zu welcher Kostenposition gehört die Quittung?</legend>
      <p className="text-xs text-muted">Wähle vor dem Hochladen die Kostenpositionen, die auf der Quittung stehen. Die Auswahl gilt für die Dateien, die du danach hinzufügst; das Gremium kann sie bei Bedarf noch anpassen.</p>
      <ul className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
        {items.map((item) => {
          const active = selected.includes(item.id);
          return <li key={item.id}>
            <label className={clsx("flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm transition-colors", active ? "bg-brand-50/60" : "hover:bg-sunken/50")}>
              <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600" checked={active} onChange={() => toggle(item.id)} />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-primary">{item.number}. {item.label}</span>
                {item.productName && <span className="text-secondary"> – {item.productName}</span>}
                {item.budgetTitle && <span className="block text-xs text-muted">Haushaltstitel {item.budgetTitle}</span>}
              </span>
            </label>
          </li>;
        })}
      </ul>
      {selected.length === 0 && <p className="text-xs font-medium text-warning-800">Bitte zuerst mindestens eine Kostenposition auswählen.</p>}
    </fieldset>
    {queue}
  </div>;
}
