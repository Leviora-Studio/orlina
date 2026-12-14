// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { SaveState } from "@/components/ui/SaveState";
import { Icon } from "@/components/ui/Icon";
import { TriangleAlert } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { PriorityOption } from "@/lib/priorities";
import type { AccountOption } from "@/lib/accounts";
import { Select } from "@/components/Select";
import { DatePicker } from "@/components/DatePicker";
import { AutoTextarea } from "@/components/AutoTextarea";
import { UserTypeahead } from "./UserTypeahead";
import { UserMultiTypeahead } from "./UserMultiTypeahead";
import { BudgetPositionsEditor } from "./BudgetPositionsEditor";
import { BUDGET_FIELDS, type BudgetPosition } from "@/lib/card-budget";
import { centsToInput } from "@/lib/money";
import { PORTAL_SUBMISSION_FIELD_KEYS } from "@/lib/application-portal/field-keys";
import {
  saveCardAction,
  type CardValues,
} from "@/app/intern/card/[id]/actions";

type U = {
  id: number;
  username: string;
  name?: string | null;
  avatarPath?: string | null;
};
type Status = "idle" | "saving" | "saved" | "error";

export function CardEditor({
  cardId,
  boardId,
  visible,
  initial,
  creator,
  assignees,
  priorities,
  accounts,
  // Feedback-Karten nennen das Feld „Einreicher"; alle anderen bleiben bei
  // „Antragsteller". Nur die Beschriftung — Spalte und API-Feld heißen
  // weiterhin `applicant`.
  applicantLabel = "Antragsteller",
  budgetPositions = [],
  budgetRevision = 0,
  budgetMode = "single",
  onDirtyChange,
  readOnly = false,
  submissionLocked = false,
  stacked = false,
}: {
  readOnly?: boolean;
  /** Schmale Seitenspalte: Felder untereinander (ab lg einspaltig). */
  stacked?: boolean;
  /** Portal-Karte: Titel und Antragsangaben stammen aus dem eingereichten Antrag und sind hier nicht bearbeitbar. */
  submissionLocked?: boolean;
  cardId: number;
  boardId: number;
  visible: string[];
  initial: {
    title: string;
    applicant: string;
    submitterEmail: string | null;
    budgetTitle: string | null;
    number: string | null;
    deadline: string | null;
    meeting: string | null;
    eventDate?: string | null;
    decisionRef: string | null;
    instructionDate: string | null;
    transferDate: string | null;
    requestedAmount: string | null;
    approvedAmount: string | null;
    actualAmount: string | null;
    priorityId: number | null;
    accountId: number | null;
    notes: string | null;
    applicantNote: string | null;
  };
  creator: U | null;
  assignees: U[];
  priorities: PriorityOption[];
  accounts: AccountOption[];
  applicantLabel?: string;
  budgetPositions?: BudgetPosition[];
  budgetRevision?: number;
  budgetMode?: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [positionsActive, setPositionsActive] = useState(budgetMode === "positions");
  const [budgetDirty, setBudgetDirty] = useState(false);
  const valuesRef = useRef<CardValues>({
    title: initial.title,
    applicant: initial.applicant,
    submitterEmail: initial.submitterEmail,
    budgetTitle: initial.budgetTitle,
    number: initial.number,
    creatorUserId: creator?.id ?? null,
    assigneeUserIds: assignees.map((a) => a.id),
    deadline: initial.deadline,
    meeting: initial.meeting,
    eventDate: initial.eventDate ?? null,
    decisionRef: initial.decisionRef,
    instructionDate: initial.instructionDate,
    transferDate: initial.transferDate,
    requestedAmount: initial.requestedAmount,
    approvedAmount: initial.approvedAmount,
    actualAmount: initial.actualAmount,
    priorityId: initial.priorityId ?? null,
    accountId: initial.accountId,
    notes: initial.notes,
    applicantNote: initial.applicantNote,
  });
  const [status, setStatus] = useState<Status>("idle");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Nur tatsächlich geänderte Felder werden gespeichert (partieller Patch).
  // Sonst würde jeder Speichervorgang den kompletten (evtl. veralteten)
  // Snapshot zurückschreiben und z. B. ein zwischenzeitlich automatisch
  // gesetztes Anweisungsdatum wieder auf null überschreiben.
  const dirty = useRef<Set<keyof CardValues>>(new Set());
  const inFlight = useRef<Promise<boolean> | null>(null);
  useEffect(() => { onDirtyChange?.(budgetDirty || status === "saving" || status === "error"); }, [budgetDirty, status, onDirtyChange]);
  const observedBudgetMode = useRef(budgetMode);
  useEffect(() => {
    if (observedBudgetMode.current === budgetMode || budgetDirty || dirty.current.size) return;
    observedBudgetMode.current = budgetMode;
    valuesRef.current = { ...valuesRef.current, budgetTitle: initial.budgetTitle, accountId: initial.accountId, requestedAmount: initial.requestedAmount, approvedAmount: initial.approvedAmount, actualAmount: initial.actualAmount };
    setPositionsActive(budgetMode === "positions");
  }, [budgetMode, budgetDirty, initial]);

  async function doSave(): Promise<boolean> {
    if (inFlight.current && !(await inFlight.current)) return false;
    const keys = [...dirty.current];
    if (keys.length === 0) {
      setStatus((s) => (s === "saving" ? "saved" : s));
      return true;
    }
    const patch: Partial<CardValues> = {};
    for (const k of keys) {
      (patch as Record<string, unknown>)[k] = valuesRef.current[k];
    }
    setStatus("saving");
    const request = saveCardAction(cardId, patch)
      .then((r) => {
        if (r.ok) {
          // Nur die gesendeten Keys als „sauber" markieren — während des
          // Requests geänderte Felder bleiben dirty und werden nachgespeichert.
          for (const k of keys) if (valuesRef.current[k] === patch[k]) dirty.current.delete(k);
          if (dirty.current.size) schedule();
          else setStatus("saved");
          return true;
        } else {
          setStatus("error");
          setErrorMsg(r.error ?? "Fehler beim Speichern.");
          return false;
        }
      })
      .catch(() => {
        setStatus("error");
        setErrorMsg("Netzwerkfehler.");
        return false;
      }).finally(() => { inFlight.current = null; });
    inFlight.current = request;
    return request;
  }

  function flushNow() {
    if (timer.current) clearTimeout(timer.current);
    doSave();
  }

  function schedule() {
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(doSave, 700);
  }

  function update(patch: Partial<CardValues>, immediate = false) {
    valuesRef.current = { ...valuesRef.current, ...patch };
    for (const k of Object.keys(patch)) {
      dirty.current.add(k as keyof CardValues);
    }
    if (immediate) flushNow();
    else schedule();
  }

  // Pro Feld eine Zelle; die Reihenfolge ergibt sich aus `visible`
  // (vom Board-Eigentümer einstellbar). Jeweils zwei nebeneinander,
  // auf kleinen Screens einspaltig.
  const fieldNodes: Record<string, ReactNode> = {
    number: (
      <div>
        <label className="label">Antragsnummer</label>
        <input
          defaultValue={valuesRef.current.number ?? ""}
          className="input"
          placeholder="automatisch"
          onChange={(e) => update({ number: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    applicant: (
      <div>
        <label className="label">{applicantLabel}</label>
        <input
          defaultValue={valuesRef.current.applicant}
          className="input"
          onChange={(e) => update({ applicant: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    submitter_email: (
      <div>
        <label className="label">E-Mail-Adresse</label>
        <input
          type="email"
          maxLength={254}
          defaultValue={valuesRef.current.submitterEmail ?? ""}
          className="input"
          onChange={(e) => update({ submitterEmail: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    budget_title: (
      <div>
        <label className="label">Haushaltstitel</label>
        <input
          defaultValue={valuesRef.current.budgetTitle ?? ""}
          className="input"
          onChange={(e) => update({ budgetTitle: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    requested_amount: (
      <div>
        <label className="label">Beantragter Betrag (€)</label>
        <input
          defaultValue={valuesRef.current.requestedAmount ?? ""}
          className="input"
          inputMode="decimal"
          placeholder="0,00"
          onChange={(e) => update({ requestedAmount: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    approved_amount: (
      <div>
        <label className="label">Genehmigter Betrag (€)</label>
        <input
          defaultValue={valuesRef.current.approvedAmount ?? ""}
          className="input"
          inputMode="decimal"
          placeholder="0,00"
          onChange={(e) => update({ approvedAmount: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    actual_amount: (
      <div>
        <label className="label">Tatsächliche Ausgaben (€)</label>
        <input
          defaultValue={valuesRef.current.actualAmount ?? ""}
          className="input"
          inputMode="decimal"
          placeholder="0,00"
          onChange={(e) => update({ actualAmount: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    instruction_date: (
      <div>
        <label className="label">Anweisungsdatum</label>
        <DatePicker
          defaultValue={valuesRef.current.instructionDate ?? ""}
          onChange={(v) => update({ instructionDate: v || null }, true)}
        />
      </div>
    ),
    transfer_date: (
      <div>
        <label className="label">Überweisungsdatum</label>
        <DatePicker
          defaultValue={valuesRef.current.transferDate ?? ""}
          onChange={(v) => update({ transferDate: v || null }, true)}
        />
      </div>
    ),
    creator: (
      <div>
        <label className="label">Ersteller</label>
        <UserTypeahead
          boardId={boardId}
          initial={creator}
          onChange={(u) => update({ creatorUserId: u?.id ?? null }, true)}
        />
      </div>
    ),
    assignee: (
      <div>
        <label className="label">Zugewiesen zu</label>
        <UserMultiTypeahead
          boardId={boardId}
          initial={assignees}
          onChange={(us) => update({ assigneeUserIds: us.map((u) => u.id) }, true)}
        />
      </div>
    ),
    deadline: (
      <div>
        <label className="label">Deadline</label>
        <DatePicker
          defaultValue={valuesRef.current.deadline ?? ""}
          onChange={(v) => update({ deadline: v || null }, true)}
        />
      </div>
    ),
    event_date: (
      <div>
        <label className="label">Veranstaltungsdatum</label>
        <DatePicker
          defaultValue={valuesRef.current.eventDate ?? ""}
          onChange={(v) => update({ eventDate: v || null }, true)}
        />
      </div>
    ),
    meeting: (
      <div>
        <label className="label">Sitzung</label>
        <DatePicker
          defaultValue={valuesRef.current.meeting ?? ""}
          onChange={(v) => update({ meeting: v || null }, true)}
        />
      </div>
    ),
    decision_ref: (
      <div>
        <label className="label">Beschlussreferenz</label>
        <input
          defaultValue={valuesRef.current.decisionRef ?? ""}
          className="input"
          onChange={(e) => update({ decisionRef: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    priority: (
      <div>
        <label className="label">Priorität</label>
        <Select
          defaultValue={
            valuesRef.current.priorityId != null
              ? String(valuesRef.current.priorityId)
              : ""
          }
          onChange={(v) => update({ priorityId: v ? Number(v) : null }, true)}
          options={[
            { value: "", label: "—" },
            ...priorities.map((p) => ({ value: String(p.id), label: p.label })),
          ]}
        />
      </div>
    ),
    account: (
      <div>
        <label className="label">Konto</label>
        <Select
          defaultValue={
            valuesRef.current.accountId
              ? String(valuesRef.current.accountId)
              : ""
          }
          onChange={(v) => update({ accountId: v ? Number(v) : null }, true)}
          options={[
            { value: "", label: "—" },
            ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
          ]}
        />
      </div>
    ),
    notes: (
      <div className="sm:col-span-2">
        <label className="label">Notizen</label>
        <AutoTextarea
          defaultValue={valuesRef.current.notes ?? ""}
          onChange={(e) => update({ notes: e.target.value })}
          onBlur={flushNow}
        />
      </div>
    ),
    applicant_note: (
      <div className="sm:col-span-2">
        <label className="label">Hinweis für Antragsteller</label>
        <AutoTextarea
          defaultValue={valuesRef.current.applicantNote ?? ""}
          onChange={(e) => update({ applicantNote: e.target.value })}
          onBlur={flushNow}
        />
        <p className="mt-1 text-xs text-amber-700">
          <Icon icon={TriangleAlert} size={14} className="mr-1 inline align-[-2px]" />Dieser Text ist über den Status-Link öffentlich für den
          Antragsteller sichtbar.
        </p>
      </div>
    ),
  };

  return (
    <div className={stacked ? "flex min-w-0 flex-col gap-4 sm:grid sm:grid-cols-2 lg:flex" : "grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"}>
      {submissionLocked ? (
        <div className={stacked ? "flex flex-col-reverse items-start gap-1 sm:col-span-2" : "flex flex-wrap items-start justify-between gap-x-3 gap-y-1 sm:col-span-2"}>
          <p className="min-w-0 flex-1 text-sm text-muted">Titel, Antragsteller, E-Mail, Veranstaltungsdatum und beantragter Betrag stammen aus dem eingereichten Antrag und stehen unter „Antragsinformationen“. Sie ändern sich nur mit einer neuen Fassung.</p>
          {readOnly ? <span className="text-xs text-muted">Lesender Zugriff</span> : <SaveIndicator status={status} errorMsg={errorMsg} />}
        </div>
      ) : (
      <div className="relative sm:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <label className="label">Titel *</label>
          {readOnly ? <span className="text-xs text-muted">Lesender Zugriff</span> : <SaveIndicator status={status} errorMsg={errorMsg} />}
        </div>
        <input
          defaultValue={valuesRef.current.title}
          className="input"
          placeholder="Titel der Karte"
          onChange={(e) => update({ title: e.target.value })}
          onBlur={flushNow}
        />
      </div>
      )}
      {visible.filter((k) => !submissionLocked || !(PORTAL_SUBMISSION_FIELD_KEYS as readonly string[]).includes(k)).map((k) =>
        positionsActive && Object.values(BUDGET_FIELDS).includes(k as never) ? null : fieldNodes[k] ? <Fragment key={k}>{fieldNodes[k]}</Fragment> : null,
      )}
      {!submissionLocked && <BudgetPositionsEditor cardId={cardId} initial={budgetPositions} revision={budgetRevision} accounts={accounts} visible={visible} active={positionsActive} onDirtyChange={setBudgetDirty} onActive={(active, single) => {
        if (single) valuesRef.current = { ...valuesRef.current, budgetTitle: single.budgetTitle, accountId: single.accountId, requestedAmount: centsToInput(single.requestedAmount), approvedAmount: centsToInput(single.approvedAmount), actualAmount: centsToInput(single.actualAmount) };
        setPositionsActive(active);
      }} />}
    </div>
  );
}

function SaveIndicator({
  status,
  errorMsg,
}: {
  status: Status;
  errorMsg: string;
}) {
  if (status !== "idle")
    return <SaveState status={status} error={errorMsg} />;
  return <span className="text-xs text-muted">Automatisches Speichern</span>;
}
