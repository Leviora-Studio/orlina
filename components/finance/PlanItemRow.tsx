// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { SaveState } from "@/components/ui/SaveState";
import { useCallback, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DeleteConfirm } from "@/components/DeleteConfirm";

type State = { error?: string; success?: string };

export function PlanItemRow({
  item,
  child = false,
  editAction,
  deleteAction,
}: {
  item: {
    id: number;
    haushaltstitel: string;
    title: string;
    plannedAmount: string;
  };
  child?: boolean;
  editAction: (prev: State, formData: FormData) => Promise<State>;
  deleteAction: () => Promise<void>;
}) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const saving = useRef(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (!dirty.current || saving.current) return;
    const form = formRef.current;
    if (!form) return;
    saving.current = true;
    dirty.current = false;
    setSaveStatus("saving");
    setError("");
    let failed = false;
    try {
      const res = await editAction({}, new FormData(form));
      if (res?.error) {
        failed = true;
        dirty.current = true;
        setSaveStatus("error");
        setError(res.error);
      } else setSaveStatus(dirty.current ? "pending" : "saved");
      // Server recomputes Summen-Warnungen → Seite aktualisieren.
      if (!res?.error) router.refresh();
    } catch {
      failed = true;
      dirty.current = true;
      setSaveStatus("error");
      setError("Speichern fehlgeschlagen. Deine Eingabe bleibt erhalten.");
    } finally {
      saving.current = false;
      // Falls während des Speicherns weitere Änderungen kamen.
      if (dirty.current && !failed) void flush();
    }
  }, [editAction, router]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setSaveStatus("pending");
    setError("");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  }, [flush]);

  return (
    <div className={`flex flex-wrap items-end gap-2 ${child ? "ml-6" : ""}`}>
      <form
        data-live-refresh-dirty={["pending","saving","error"].includes(saveStatus)}
        ref={formRef}
        onSubmit={(e) => e.preventDefault()}
        className="flex flex-1 flex-wrap items-end gap-2"
      >
        <div className="w-28">
          <label className="label">Haushaltstitel</label>
          <input
            name="haushaltstitel"
            defaultValue={item.haushaltstitel}
            className="input"
            onChange={schedule}
            onBlur={() => void flush()}
          />
        </div>
        <div className="min-w-[160px] flex-1">
          <label className="label">Bezeichnung</label>
          <input
            name="title"
            defaultValue={item.title}
            className="input"
            onChange={schedule}
            onBlur={() => void flush()}
          />
        </div>
        <div className="w-32">
          <label className="label">Betrag (€)</label>
          <input
            name="plannedAmount"
            defaultValue={item.plannedAmount}
            className="input"
            inputMode="decimal"
            placeholder="0,00"
            onChange={schedule}
            onBlur={() => void flush()}
          />
        </div>
        <div className="w-full text-xs" aria-live="polite" role="status">
          {saveStatus === "idle" && <span className="text-muted">Automatisches Speichern aktiv</span>}
          {saveStatus === "pending" && <SaveState status="dirty" dirtyLabel="Änderungen werden automatisch gespeichert …" />}
          {saveStatus === "saving" && <SaveState status="saving" savingLabel="Wird gespeichert …" />}
          {saveStatus === "saved" && <SaveState status="saved" savedLabel="Automatisch gespeichert" />}
          {saveStatus === "error" && <SaveState status="error" error={error} onRetry={() => void flush()} />}
        </div>
      </form>
      <DeleteConfirm
        action={deleteAction}
        requireWord={false}
        compact
        buttonLabel="✕"
        buttonClassName="btn-danger btn-sm"
        title="Position löschen"
        message="Die Position wird aus dem Haushaltsplan entfernt."
      />
    </div>
  );
}
