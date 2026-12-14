// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { SaveState } from "@/components/ui/SaveState";
import { useCallback, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DeleteConfirm } from "@/components/DeleteConfirm";

type State = { error?: string; success?: string };

/**
 * Eine Position im Haushaltsplan-Editor (Finanzübersicht und Finanz-Vorlage),
 * mit automatischem Speichern und Speicherstatus je Position.
 *
 * - `title`: Haushaltstitel mit Titelnummer, Bezeichnung und Ansatz. Haben seine
 *   davon-Positionen Beträge, ist der Ansatz deren Summe (`sumAmount`) und wird
 *   nur angezeigt.
 * - `davon`: nur Bezeichnung und Betrag, ohne eigene Titelnummer. Eine bisherige
 *   Titelnummer (Altbestand) erscheint als Hinweis und wird nicht gesendet.
 */
export function PlanItemRow({
  item,
  variant = "title",
  sumAmount = null,
  editAction,
  deleteAction,
}: {
  item: {
    id: number;
    haushaltstitel: string;
    title: string;
    plannedAmount: string;
  };
  variant?: "title" | "davon";
  /** Formatierte Summe der davon-Beträge (nur bei Titeln mit davon-Beträgen). */
  sumAmount?: string | null;
  editAction: (prev: State, formData: FormData) => Promise<State>;
  deleteAction: () => Promise<void>;
}) {
  const router = useRouter();
  const uid = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const saving = useRef(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "pending" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");
  const davon = variant === "davon";
  const legacyCode = davon ? item.haushaltstitel.trim() : "";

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
      // Server berechnet den Ansatz des Titels (Summe der davon-Beträge) neu → Seite aktualisieren.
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

  const field = { onChange: schedule, onBlur: () => void flush() };

  return (
    <div className={`flex items-start gap-2 ${davon ? "ml-4 border-l-2 border-subtle pl-3 sm:ml-6 sm:pl-4" : ""}`}>
      <form
        data-live-refresh-dirty={["pending","saving","error"].includes(saveStatus)}
        ref={formRef}
        onSubmit={(e) => e.preventDefault()}
        className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2 gap-y-1"
      >
        {!davon && (
          <div className="w-24 sm:w-28">
            <label className="label" htmlFor={`${uid}-code`}>Titelnummer</label>
            <input id={`${uid}-code`} name="haushaltstitel" defaultValue={item.haushaltstitel} className="input tabular-nums" {...field} />
          </div>
        )}
        <div className="w-full min-w-0 sm:w-auto sm:min-w-[12rem] sm:flex-1">
          <label className="label" htmlFor={`${uid}-title`}>{davon ? "davon – Bezeichnung" : "Bezeichnung"}</label>
          <input id={`${uid}-title`} name="title" defaultValue={item.title} className="input" {...field} />
          {legacyCode && <p className="mt-1 text-xs tabular-nums text-muted">bisherige Titelnummer {legacyCode}</p>}
        </div>
        <div className="w-full sm:w-40">
          <label className="label" htmlFor={`${uid}-amount`}>{davon ? "Betrag (€)" : sumAmount != null ? "Ansatz" : "Ansatz (€)"}</label>
          {sumAmount != null ? (
            <>
              <output id={`${uid}-amount`} className="flex h-9 w-full items-center justify-end rounded-lg border border-subtle bg-sunken px-3 text-sm font-semibold tabular-nums text-primary" aria-describedby={`${uid}-sum-hint`}>
                {sumAmount}
              </output>
              <p id={`${uid}-sum-hint`} className="mt-1 text-xs text-muted">Summe der davon-Positionen</p>
            </>
          ) : (
            <input id={`${uid}-amount`} name="plannedAmount" defaultValue={item.plannedAmount} className="input text-right tabular-nums" inputMode="decimal" placeholder="0,00" {...field} />
          )}
        </div>
        <div className="w-full text-xs" aria-live="polite" role="status">
          {saveStatus === "idle" && <span className="text-muted">Automatisches Speichern aktiv</span>}
          {saveStatus === "pending" && <SaveState status="dirty" dirtyLabel="Änderungen werden automatisch gespeichert …" />}
          {saveStatus === "saving" && <SaveState status="saving" savingLabel="Wird gespeichert …" />}
          {saveStatus === "saved" && <SaveState status="saved" savedLabel="Automatisch gespeichert" />}
          {saveStatus === "error" && <SaveState status="error" error={error} onRetry={() => void flush()} />}
        </div>
      </form>
      {/* Platzhalter in Labelhöhe: Der Löschen-Button steht auf Höhe der Eingabefelder. */}
      <div className="shrink-0">
        <span className="label invisible" aria-hidden>Löschen</span>
        <DeleteConfirm
          action={deleteAction}
          requireWord={false}
          compact
          buttonLabel="✕"
          buttonClassName="btn-danger-outline w-9 px-0"
          title={davon ? "davon-Position löschen" : "Haushaltstitel löschen"}
          message={davon ? "Die davon-Position wird entfernt. Der Ansatz des Haushaltstitels wird aus den übrigen davon-Beträgen neu berechnet." : "Der Haushaltstitel wird samt seinen davon-Positionen aus dem Haushaltsplan entfernt."}
        />
      </div>
    </div>
  );
}
