// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useCallback, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { Select, type SelectOption } from "@/components/Select";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { SaveState } from "@/components/ui/SaveState";
import { Icon } from "@/components/ui/Icon";
import { centsToInput, formatCents, parseEuroToCents } from "@/lib/money";

type State = { error?: string; success?: string };

/** Ausgaben-Haushaltstitel mit wirksamem Ansatz und ggf. festgelegtem Restbetrag. */
export type ReserveTitle = { id: number; label: string; planned: number | null; reserve: number | null };

type SaveAction = (previousItemId: number | null, prev: State, formData: FormData) => Promise<State>;
type RemoveAction = (itemId: number) => Promise<void>;

function optionLabel(t: ReserveTitle) {
  return t.planned == null ? t.label : `${t.label} (Ansatz ${formatCents(t.planned)})`;
}

/** Hinweis unter einer Zeile: ohne Ausgaben frei planbarer Betrag; Warnung, wenn der Restbetrag den Ansatz übersteigt. */
function ReserveHint({ title, amount }: { title: ReserveTitle | undefined; amount: string }) {
  if (!title) return null;
  const cents = parseEuroToCents(amount);
  if (cents == null) return null;
  const planned = title.planned ?? 0;
  const free = planned - cents;
  return (
    <p className={`text-xs ${free < 0 ? "font-medium text-danger-700" : "text-muted"}`}>
      {free < 0 && <Icon icon={TriangleAlert} size={12} className="mr-1 inline align-[-1px]" />}
      Ohne Ausgaben frei planbar: {formatCents(free)}
      {free < 0 ? ` – der Restbetrag ist höher als der Ansatz (${formatCents(planned)}).` : ""}
    </p>
  );
}

/** Eine festgelegte Rücklage: Haushaltstitel und Betrag, automatisch gespeichert. */
function ReserveRow({
  row,
  titles,
  saveAction,
  removeAction,
}: {
  row: ReserveTitle;
  titles: ReserveTitle[];
  saveAction: SaveAction;
  removeAction: RemoveAction;
}) {
  const router = useRouter();
  const uid = useId();
  const [titleId, setTitleId] = useState(String(row.id));
  const [amount, setAmount] = useState(centsToInput(row.reserve));
  const values = useRef({ titleId: String(row.id), amount: centsToInput(row.reserve) });
  const savedId = useRef(row.id);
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
    saving.current = true;
    dirty.current = false;
    setSaveStatus("saving");
    setError("");
    let failed = false;
    const { titleId: nextId, amount: nextAmount } = values.current;
    try {
      const fd = new FormData();
      fd.set("itemId", nextId);
      fd.set("amount", nextAmount);
      const res = await saveAction(savedId.current, {}, fd);
      if (res?.error) {
        failed = true;
        dirty.current = true;
        setSaveStatus("error");
        setError(res.error);
      } else {
        savedId.current = Number(nextId);
        setSaveStatus(dirty.current ? "pending" : "saved");
        router.refresh();
      }
    } catch {
      failed = true;
      dirty.current = true;
      setSaveStatus("error");
      setError("Speichern fehlgeschlagen. Deine Eingabe bleibt erhalten.");
    } finally {
      saving.current = false;
      if (dirty.current && !failed) void flush();
    }
  }, [saveAction, router]);

  const schedule = useCallback((delay = 700) => {
    dirty.current = true;
    setSaveStatus("pending");
    setError("");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), delay);
  }, [flush]);

  // Wählbar: der eigene Titel und alle Titel ohne Restbetrag.
  const options: SelectOption[] = titles
    .filter((t) => t.reserve == null || t.id === savedId.current || String(t.id) === titleId)
    .map((t) => ({ value: String(t.id), label: optionLabel(t) }));
  const current = titles.find((t) => String(t.id) === titleId);

  return (
    <div className="flex items-start gap-2 rounded-xl border border-subtle bg-surface p-3 shadow-xs sm:p-4">
      <form
        data-live-refresh-dirty={["pending", "saving", "error"].includes(saveStatus)}
        onSubmit={(e) => e.preventDefault()}
        className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2 gap-y-1"
      >
        <div className="w-full min-w-0 sm:w-auto sm:min-w-[14rem] sm:flex-1">
          <label className="label" htmlFor={`${uid}-title`}>Aus Haushaltstitel</label>
          <Select
            id={`${uid}-title`}
            options={options}
            value={titleId}
            searchable={options.length > 8}
            ariaLabel="Haushaltstitel"
            onChange={(v) => {
              setTitleId(v);
              values.current.titleId = v;
              schedule(0);
            }}
          />
        </div>
        <div className="w-full sm:w-40">
          <label className="label" htmlFor={`${uid}-amount`}>Restbetrag (€)</label>
          <input
            id={`${uid}-amount`}
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              values.current.amount = e.target.value;
              schedule();
            }}
            onBlur={() => void flush()}
            className="input text-right tabular-nums"
            inputMode="decimal"
            placeholder="0,00"
          />
        </div>
        <div className="w-full">
          <ReserveHint title={current} amount={amount} />
        </div>
        <div className="w-full text-xs" aria-live="polite" role="status">
          {saveStatus === "idle" && <span className="text-muted">Automatisches Speichern aktiv</span>}
          {saveStatus === "pending" && <SaveState status="dirty" dirtyLabel="Änderungen werden automatisch gespeichert …" />}
          {saveStatus === "saving" && <SaveState status="saving" savingLabel="Wird gespeichert …" />}
          {saveStatus === "saved" && <SaveState status="saved" savedLabel="Automatisch gespeichert" />}
          {saveStatus === "error" && <SaveState status="error" error={error} onRetry={() => void flush()} />}
        </div>
      </form>
      <div className="shrink-0">
        <span className="label invisible" aria-hidden>Entfernen</span>
        <DeleteConfirm
          action={() => removeAction(savedId.current)}
          requireWord={false}
          compact
          buttonLabel="✕"
          buttonClassName="btn-danger-outline w-9 px-0"
          title="Restbetrag entfernen"
          message="Der Restbetrag zum Jahresende wird entfernt. Der Haushaltstitel und sein Ansatz bleiben unverändert."
        />
      </div>
    </div>
  );
}

/** Neuen Restbetrag festlegen: Haushaltstitel wählen, Betrag eingeben, hinzufügen. */
function AddReserveForm({ titles, saveAction }: { titles: ReserveTitle[]; saveAction: SaveAction }) {
  const router = useRouter();
  const uid = useId();
  const [titleId, setTitleId] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  const free = titles.filter((t) => t.reserve == null);
  if (!free.length) return null;

  const submit = () => {
    setError("");
    if (!titleId) {
      setError("Bitte einen Ausgaben-Haushaltstitel auswählen.");
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set("itemId", titleId);
      fd.set("amount", amount);
      try {
        const res = await saveAction(null, {}, fd);
        if (res?.error) {
          setError(res.error);
          return;
        }
        setTitleId("");
        setAmount("");
        router.refresh();
      } catch {
        setError("Speichern fehlgeschlagen. Deine Eingabe bleibt erhalten.");
      }
    });
  };

  return (
    <form
      data-live-refresh-dirty={titleId !== "" || amount !== ""}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="space-y-1 rounded-xl border border-dashed border-default p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-full min-w-0 sm:w-auto sm:min-w-[14rem] sm:flex-1">
          <label className="label" htmlFor={`${uid}-title`}>Aus Haushaltstitel</label>
          <Select
            id={`${uid}-title`}
            options={free.map((t) => ({ value: String(t.id), label: optionLabel(t) }))}
            value={titleId}
            onChange={setTitleId}
            searchable={free.length > 8}
            placeholder="Haushaltstitel wählen …"
            ariaLabel="Haushaltstitel"
          />
        </div>
        <div className="w-full sm:w-40">
          <label className="label" htmlFor={`${uid}-amount`}>Restbetrag (€)</label>
          <input id={`${uid}-amount`} value={amount} onChange={(e) => setAmount(e.target.value)} className="input text-right tabular-nums" inputMode="decimal" placeholder="0,00" />
        </div>
        <button type="submit" className="btn-secondary max-sm:w-full" disabled={pending}>
          {pending ? "Wird gespeichert …" : "+ Restbetrag festlegen"}
        </button>
      </div>
      <ReserveHint title={free.find((t) => String(t.id) === titleId)} amount={amount} />
      {error && <p role="alert" className="text-xs font-medium text-danger-700">{error}</p>}
    </form>
  );
}

/**
 * Abschnitt „Restbetrag zum Jahresende“ im Haushaltsplan-Editor und in der
 * Finanz-Vorlage: je Ausgaben-Haushaltstitel ein optionaler Betrag, der am
 * Jahresende übrig bleiben soll. Mehrere Titel können einen Restbetrag haben.
 */
export function YearEndReserveEditor({
  titles,
  saveAction,
  removeAction,
}: {
  titles: ReserveTitle[];
  saveAction: SaveAction;
  removeAction: RemoveAction;
}) {
  const rows = titles.filter((t) => t.reserve != null);
  const total = rows.reduce((s, t) => s + (t.reserve ?? 0), 0);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold text-primary">Restbetrag zum Jahresende</h2>
        {rows.length > 0 && <span className="text-small font-semibold tabular-nums text-primary">Summe {formatCents(total)}</span>}
      </div>
      <p className="text-small text-secondary">
        Lege fest, welcher Betrag am Jahresende aus einem Ausgaben-Haushaltstitel übrig bleiben soll. Er erscheint in
        allen Auswertungen als „Restbetrag (Ziel)“; „frei verfügbar“ ist der Ansatz abzüglich Ausgaben und Restbetrag.
      </p>
      {titles.length === 0 ? (
        <p className="rounded-lg border border-subtle bg-neutral-50 px-4 py-3 text-small text-muted">Lege zuerst einen Ausgaben-Haushaltstitel an.</p>
      ) : (
        <>
          {rows.map((row) => (
            <ReserveRow key={row.id} row={row} titles={titles} saveAction={saveAction} removeAction={removeAction} />
          ))}
          <AddReserveForm titles={titles} saveAction={saveAction} />
        </>
      )}
    </section>
  );
}
