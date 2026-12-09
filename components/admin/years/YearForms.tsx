// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useActionState, useMemo, useState } from "react";
import { Select } from "@/components/Select";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  addYearAccountAction, archiveYearAction, assignBoardToYearAction, closeBoardAction, closeCashbookAction,
  closeFinanceBoardAction, createFiscalYearAction, deleteFiscalYearAction, grantArchiveAction, moveCashbookEntriesAction, removeYearAccountAction, removeYearBoardAction, transferCardsAction,
  type YearState,
} from "@/app/admin/jahre/actions";

type Option = { id: number; name: string };

function Result({ state }: { state: YearState }) {
  return (
    <>
      {state.error && <p role="alert" className="whitespace-pre-line text-sm text-red-700">{state.error}</p>}
      {state.success && <p role="status" className="text-sm text-green-700">{state.success}</p>}
      {!!state.hints?.length && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-warning-800" role="status">
          {state.hints.map((hint) => <li key={hint}>{hint}</li>)}
        </ul>
      )}
    </>
  );
}

export function CreateYearForm({ defaultYear }: { defaultYear: number }) {
  const [state, action, pending] = useActionState(createFiscalYearAction, {} as YearState);
  return (
    <form action={action} noValidate className="card flex flex-wrap items-end gap-3 p-5">
      <div className="w-36">
        <label htmlFor="fiscal-year" className="label">Haushaltsjahr</label>
        <input id="fiscal-year" name="year" className="input" inputMode="numeric" maxLength={4} defaultValue={defaultYear} />
      </div>
      <button className="btn-primary" disabled={pending}>Jahr anlegen</button>
      <div className="w-full"><Result state={state} /></div>
    </form>
  );
}

export function AddYearAccountForm({ yearId, accounts, cashbooks, financeBoards, templates }: {
  yearId: number;
  accounts: Option[];
  cashbooks: Option[];
  financeBoards: Option[];
  templates: Option[];
}) {
  const [state, action, pending] = useActionState(addYearAccountAction.bind(null, yearId), {} as YearState);
  const [financeChoice, setFinanceChoice] = useState("");
  return (
    <form action={action} noValidate onReset={(event) => event.preventDefault()} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`year-account-${yearId}`}>Konto</label>
          <Select id={`year-account-${yearId}`} name="accountId" searchable placeholder="Konto auswählen" options={accounts.map((a) => ({ value: String(a.id), label: a.name }))} />
        </div>
        <div>
          <label className="label" htmlFor={`year-cashbook-${yearId}`}>Kassenbuch</label>
          <Select id={`year-cashbook-${yearId}`} name="cashbookId" defaultValue="" options={[{ value: "", label: "Neues Kassenbuch anlegen" }, ...cashbooks.map((b) => ({ value: String(b.id), label: `Vorhandenes zuordnen: ${b.name}` }))]} />
        </div>
        <div>
          <label className="label" htmlFor={`year-finance-${yearId}`}>Finanzübersicht</label>
          <Select id={`year-finance-${yearId}`} name="financeBoardId" value={financeChoice} onChange={setFinanceChoice} options={[{ value: "", label: "Neue Finanzübersicht anlegen" }, ...financeBoards.map((f) => ({ value: String(f.id), label: `Vorhandene zuordnen: ${f.name}` }))]} />
        </div>
        {!financeChoice && (
          <div>
            <label className="label" htmlFor={`year-template-${yearId}`}>Haushaltsplan-Vorlage</label>
            <Select id={`year-template-${yearId}`} name="templateId" defaultValue="" options={[{ value: "", label: "Ohne Vorlage" }, ...templates.map((t) => ({ value: String(t.id), label: t.name }))]} />
          </div>
        )}
      </div>
      <p className="text-xs text-slate-500">Jedes Konto hat pro Jahr genau ein Kassenbuch und eine Finanzübersicht. Vorhandene Bestände ohne Konto können hier einmalig zugeordnet werden; ihre Inhalte bleiben unverändert.</p>
      <button className="btn-primary" disabled={pending || !accounts.length}>Konto hinzufügen</button>
      <Result state={state} />
    </form>
  );
}

export function AssignBoardForm({ yearId, boards }: { yearId: number; boards: Option[] }) {
  const [state, action, pending] = useActionState(assignBoardToYearAction.bind(null, yearId), {} as YearState);
  if (!boards.length) return null;
  return (
    <form action={action} noValidate className="flex flex-wrap items-end gap-3">
      <div className="w-full sm:w-72">
        <label className="label" htmlFor={`assign-board-${yearId}`}>Vorhandenes Antragsboard zuordnen</label>
        <Select id={`assign-board-${yearId}`} name="boardId" searchable placeholder="Antragsboard auswählen" options={boards.map((b) => ({ value: String(b.id), label: b.name }))} />
      </div>
      <button className="btn-secondary" disabled={pending}>Zuordnen</button>
      <div className="w-full"><Result state={state} /></div>
    </form>
  );
}

export function CloseResourceButton({ kind, yearId, id, name }: { kind: "board" | "cashbook" | "finance"; yearId: number; id: number; name: string }) {
  const action = kind === "board" ? closeBoardAction : kind === "cashbook" ? closeCashbookAction : closeFinanceBoardAction;
  const label = kind === "board" ? "Antragsboard" : kind === "cashbook" ? "Kassenbuch" : "Finanzübersicht";
  return (
    <ConfirmButton
      action={(confirmation) => action(yearId, id, confirmation ?? "")}
      label="Sperren"
      className="btn-secondary btn-sm"
      title={`${label} „${name}“ sperren`}
      message="Das Sperren ist endgültig. Danach kann niemand mehr etwas ändern, auch keine Admins. Bis zur Archivierung des Jahres bleibt es für die bisherigen Freigaben lesbar."
      confirmLabel="Endgültig sperren"
      confirmClassName="btn-danger"
      requireTyped="SPERREN"
    />
  );
}

export function RemoveYearAccountButton({ yearId, accountId, accountName, year }: { yearId: number; accountId: number; accountName: string; year: number }) {
  return (
    <ConfirmButton
      action={(confirmation) => removeYearAccountAction(yearId, accountId, confirmation ?? "")}
      label="Aus dem Jahr entfernen"
      className="btn-secondary btn-sm"
      title={`Konto „${accountName}“ aus ${year} entfernen`}
      message="Das Konto wird aus dem Haushaltsjahr entfernt; sein Kassenbuch und seine Finanzübersicht werden endgültig gelöscht, einschließlich Freigaben und Einstellungen. Das geht nur, solange noch nichts daran hängt: keine Kassenbuchvorgänge, kein Anweisungsformular, kein Haushaltsplan, keine Freigabe für Antragsboards des Jahres und keine Einplanungen."
      confirmLabel="Endgültig entfernen"
      confirmClassName="btn-danger"
      requireTyped="ENTFERNEN"
    />
  );
}

export function RemoveYearBoardButton({ yearId, boardId, boardName, year }: { yearId: number; boardId: number; boardName: string; year: number }) {
  return (
    <ConfirmButton
      action={(confirmation) => removeYearBoardAction(yearId, boardId, confirmation ?? "")}
      label="Board löschen"
      className="btn-secondary btn-sm"
      title={`Antragsboard „${boardName}“ (${year}) löschen`}
      message="Das Antragsboard wird endgültig gelöscht, einschließlich Spalten, Feldern, Freigaben und Einstellungen. Das gilt auch für ein zugeordnetes vorhandenes Board. Das geht nur, solange es noch vollständig leer ist: keine Karten (auch nicht im Papierkorb), kein Anweisungsformular und kein öffentliches Formular, das darauf leitet."
      confirmLabel="Endgültig löschen"
      confirmClassName="btn-danger"
      requireTyped="LÖSCHEN"
    />
  );
}

export function DeleteYearButton({ yearId, year }: { yearId: number; year: number }) {
  return (
    <ConfirmButton
      action={(confirmation) => deleteFiscalYearAction(yearId, confirmation ?? "")}
      label="Jahr löschen"
      className="btn-secondary"
      title={`Haushaltsjahr ${year} löschen`}
      message="Das Jahr wird mit allen Antragsboards, Kassenbüchern und Finanzübersichten endgültig gelöscht, einschließlich Freigaben und Einstellungen. Das geht nur, solange noch nichts darin steht: keine Karten, keine Kassenbuchvorgänge, keine Haushaltstitel im Haushaltsplan und nichts gesperrt."
      confirmLabel="Endgültig löschen"
      confirmClassName="btn-danger"
      requireTyped="LÖSCHEN"
    />
  );
}

export function ArchiveYearButton({ yearId, year }: { yearId: number; year: number }) {
  return (
    <ConfirmButton
      action={(confirmation) => archiveYearAction(yearId, confirmation ?? "")}
      label="Jahr archivieren"
      className="btn-primary"
      title={`Haushaltsjahr ${year} archivieren`}
      message="Alle Antragsboards, Kassenbücher und Finanzübersichten des Jahres wandern ins Archiv. Dort sind sie nur noch für Personen mit Archiv-Freigabe lesbar; bisherige Freigaben gelten nicht mehr. Aus dem Archiv kann nichts gelöscht werden."
      confirmLabel="Endgültig archivieren"
      confirmClassName="btn-danger"
      requireTyped="ARCHIVIEREN"
    />
  );
}

export function TransferCardsForm({ yearId, board, cards, targets }: {
  yearId: number;
  board: Option;
  cards: { id: number; label: string; statusName: string }[];
  targets: { id: number; name: string; statuses: Option[] }[];
}) {
  const [state, action, pending] = useActionState(transferCardsAction.bind(null, yearId), {} as YearState);
  const [target, setTarget] = useState(targets[0] ? String(targets[0].id) : "");
  const statuses = useMemo(() => targets.find((t) => String(t.id) === target)?.statuses ?? [], [target, targets]);
  const [status, setStatus] = useState(statuses[0] ? String(statuses[0].id) : "");
  return (
    <form action={action} noValidate onReset={(event) => event.preventDefault()} className="space-y-3">
      <h4 className="text-sm font-semibold text-primary">{board.name}: offene Karten</h4>
      <fieldset disabled={pending} className="grid gap-2 sm:grid-cols-2">
        <legend className="sr-only">Karten auswählen</legend>
        {cards.map((card) => (
          <label key={card.id} className="flex gap-2 rounded-lg bg-slate-50 p-3 text-sm">
            <input type="checkbox" name="cardId" value={card.id} />
            <span className="min-w-0"><span className="font-medium text-primary">{card.label}</span><span className="block text-xs text-muted">{card.statusName}</span></span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={`transfer-target-${board.id}`}>Zielboard</label>
          <Select id={`transfer-target-${board.id}`} name="targetBoardId" value={target} onChange={(value) => { setTarget(value); const next = targets.find((t) => String(t.id) === value)?.statuses[0]; setStatus(next ? String(next.id) : ""); }} options={targets.map((t) => ({ value: String(t.id), label: t.name }))} />
        </div>
        <div>
          <label className="label" htmlFor={`transfer-status-${board.id}`}>Zielspalte</label>
          <Select id={`transfer-status-${board.id}`} name="targetStatusId" value={status} onChange={setStatus} options={statuses.map((s) => ({ value: String(s.id), label: s.name }))} />
        </div>
      </div>
      <p className="text-xs text-slate-500">Die Karte wird mit allen Angaben, Dateien, Einplanungen, Kommentaren und ihrem Verlauf verschoben; Nummer und Status-Link bleiben gleich. Ihre Einplanung zählt danach im Jahr des Zielboards, bereits gebuchte Zahlungen werden angerechnet.</p>
      <button className="btn-secondary" disabled={pending}>Ausgewählte Karten übertragen</button>
      <Result state={state} />
    </form>
  );
}

export function MoveEntriesForm({ yearId, targetId, targetName, entries }: {
  yearId: number;
  targetId: number;
  targetName: string;
  entries: { id: number; label: string; detail: string; blocked: boolean; titleMissing: boolean }[];
}) {
  const [state, action, pending] = useActionState(moveCashbookEntriesAction.bind(null, yearId, targetId), {} as YearState);
  return (
    <form action={action} noValidate onReset={(event) => event.preventDefault()} className="space-y-3">
      <fieldset disabled={pending} className="space-y-2">
        <legend className="sr-only">Vorgänge auswählen</legend>
        {entries.map((entry) => (
          <label key={entry.id} className={`flex gap-2 rounded-lg p-3 text-sm ${entry.titleMissing ? "bg-danger-50" : "bg-slate-50"} ${entry.blocked ? "opacity-60" : ""}`}>
            <input type="checkbox" name="entryId" value={entry.id} disabled={entry.blocked} />
            <span className="min-w-0">
              <span className="font-medium text-primary">{entry.label}</span>
              <span className="block text-xs text-muted">{entry.detail}</span>
              {entry.titleMissing && <span className="block text-xs font-medium text-danger-700">Haushaltstitel fehlt im Haushaltsplan von „{targetName}“. Nach dem Verschieben bleibt der Vorgang rot, bis er dort per Korrekturbuchung auf einen vorhandenen Titel umgebucht ist.</span>}
              {entry.blocked && <span className="block text-xs text-muted">Gehört zu einer Korrekturkette mit bereits datierter Buchung und bleibt in diesem Jahr.</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-xs text-slate-500">Alle Angaben, Unterschriften, Dateien, Buchungsnummer und Verlauf bleiben exakt erhalten. Der Buchungstag wird danach im Kassenbuch „{targetName}“ eingetragen.</p>
      <button className="btn-secondary" disabled={pending}>Ausgewählte Vorgänge verschieben</button>
      <Result state={state} />
    </form>
  );
}

export function GrantArchiveForm({ users, groups }: { users: Option[]; groups: Option[] }) {
  const [state, action, pending] = useActionState(grantArchiveAction, {} as YearState);
  const [kind, setKind] = useState("user");
  return (
    <form action={action} noValidate onReset={(event) => event.preventDefault()} className="flex flex-wrap items-end gap-3">
      <div className="w-36">
        <label className="label" htmlFor="archive-kind">Art</label>
        <Select id="archive-kind" name="kind" value={kind} onChange={setKind} options={[{ value: "user", label: "Person" }, { value: "group", label: "Gruppe" }]} />
      </div>
      <div className="w-full sm:w-72">
        <label className="label" htmlFor="archive-subject">{kind === "group" ? "Gruppe" : "Person"}</label>
        <Select key={kind} id="archive-subject" name="subjectId" searchable placeholder="Bitte auswählen" options={(kind === "group" ? groups : users).map((o) => ({ value: String(o.id), label: o.name }))} />
      </div>
      <button className="btn-primary" disabled={pending}>Lesend freigeben</button>
      <div className="w-full"><Result state={state} /></div>
    </form>
  );
}
