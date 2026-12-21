// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { DensityToggle, useDensity } from "@/components/ui/Density";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {ExportControls} from "@/components/export/ExportControls";
import {cashbookExportColumns} from "@/lib/cashbook/export";
import {exportColumns} from "@/lib/export-selection";
import { Modal } from "@/components/Modal";
import { Select } from "@/components/Select";
import { hasOpenCashbookFlag, type CashbookEntryKind, type CashbookPayment } from "@/lib/cashbook-types";
import { formatCents } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";

const columns = [
  { key: "bookingNumber", label: "Buchungsnummer" },
  { key: "kind", label: "Art" },
  { key: "number", label: "Antrags-/G-Nummer" },
  { key: "holder", label: "Kontoinhaber / Erhalten von" },
  { key: "amount", label: "Betrag" },
  { key: "budgetTitle", label: "Haushaltstitel" },
  { key: "iban", label: "IBAN" },
  { key: "bank", label: "Bank" },
  { key: "purpose", label: "Verwendungszweck" },
  { key: "authorizedAt", label: "Angewiesen / gebucht" },
  { key: "bookingDate", label: "Buchungstag" },
  { key: "correction", label: "Buchungsstand" },
  { key: "meeting", label: "Sitzung" },
] as const;
type ColumnKey = typeof columns[number]["key"];
type LedgerView = { order: ColumnKey[]; hidden: ColumnKey[]; sort: { key: ColumnKey; direction: 1 | -1 } };
const isColumnKey = (key: unknown): key is ColumnKey => columns.some(column => column.key === key);
const defaultView = (): LedgerView => ({ order: columns.map(column => column.key), hidden: [], sort: { key: "authorizedAt", direction: -1 } });

export type LedgerRow = {
  /** Einnahmen werden direkt gebucht; fehlend = Ausgabe (bisheriger Bestand). */
  kind?: CashbookEntryKind;
  meeting?:string|null;
  bookingNumber: string | null;
  flaggedAt: string | null;
  flagResolvedAt: string | null;
  id: number;
  data: CashbookPayment;
  authorizedAt: string | null;
  bookingDate: string | null;
  correctsId: number | null;
  correctsNumber: string | null;
};

function cellValue(row: LedgerRow, key: ColumnKey): string | number {
  if (key === "meeting") return row.meeting??"";
  if (key === "kind") return row.kind === "income" ? "Einnahme" : "Ausgabe";
  // Einnahmen positiv, Ausgaben negativ: Sortieren nach Betrag trennt beide Arten.
  if (key === "amount") return row.kind === "income" ? row.data.amount : -row.data.amount;
  if (key === "bookingNumber") return row.bookingNumber ?? "";
  if (key === "correction") return row.correctsId ? `Korrektur zu ${row.correctsNumber ?? "unbekannter Buchung"}` : "Original";
  if (key === "authorizedAt") return row.authorizedAt ?? "";
  if (key === "bookingDate") return row.bookingDate ?? "";
  return row.data[key];
}

function displayValue(row: LedgerRow, key: ColumnKey): string {
  if (key === "amount") return `${row.kind === "income" ? "+" : "−"} ${formatCents(row.data.amount)}`;
  if (key === "authorizedAt") return row.authorizedAt ? formatDateTime(row.authorizedAt, "medium") : "—";
  if (key === "bookingDate") return row.bookingDate ? row.bookingDate.split("-").reverse().join(".") : "—";
  if (key === "iban") return !row.data.iban ? "—" : row.data.iban.replace(/\s/g, "").replace(/(.{4})(?=.)/g, "$1 ");
  return String(cellValue(row, key) || "—");
}

function columnWidth(key: ColumnKey) {
  if (key === "purpose") return "min-w-56 max-w-sm whitespace-normal break-words";
  if (key === "holder" || key === "bank") return "min-w-40 max-w-64 whitespace-normal break-words";
  return "whitespace-nowrap";
}

function SortableLedgerColumn({ columnKey, label, checked, onToggle }: {
  columnKey: ColumnKey; label: string; checked: boolean; onToggle: (checked: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: columnKey });
  return <li ref={setNodeRef} data-live-refresh-block={isDragging}
    style={{ transform: CSS.Transform.toString(transform), transition, position: "relative", zIndex: isDragging ? 1 : undefined }}
    className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${isDragging ? "border-brand-300 bg-brand-50 shadow-md" : "border-subtle bg-surface"}`}
  >
    <button ref={setActivatorNodeRef} type="button" {...attributes} {...listeners} aria-label={`${label} verschieben`}
      className="flex h-8 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted outline-none hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-brand-500 active:cursor-grabbing"
    >
      <svg aria-hidden="true" width="12" height="16" viewBox="0 0 12 16" fill="currentColor"><circle cx="3" cy="3" r="1.2"/><circle cx="9" cy="3" r="1.2"/><circle cx="3" cy="8" r="1.2"/><circle cx="9" cy="8" r="1.2"/><circle cx="3" cy="13" r="1.2"/><circle cx="9" cy="13" r="1.2"/></svg>
    </button>
    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="h-4 w-4 shrink-0 rounded border-slate-300 accent-brand-600" checked={checked} onChange={event => onToggle(event.target.checked)}/><span>{label}</span></label>
  </li>;
}

export function LedgerTable({ bookId, rows, userId, invalidTitleIds = [], balance }: { bookId: number; rows: LedgerRow[]; userId: number; /** Kontostand aus Anfangsbestand, Einnahmen und Ausgaben der aktuell gültigen Buchungsstände. */ balance?: { opening: number; hasOpening: boolean; income: number; expense: number; balance: number }; /** Aktuelle Stände mit Haushaltstitel außerhalb des Haushaltsplans (nach Jahresübertrag). */ invalidTitleIds?: number[] }) {
  const router = useRouter();
  const storageKey = `cashbook-view-${userId}-${bookId}`;
  const [view, setView] = useState<LedgerView>(defaultView);
  const [density, setDensity] = useDensity(`orlina:cashbook:${bookId}:user:${userId}:density`);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const columnSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    let next = defaultView();
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (saved && typeof saved === "object") {
        const order: ColumnKey[] = Array.isArray(saved.order) ? [...new Set(saved.order.filter(isColumnKey) as ColumnKey[])] : [];
        next = {
          order: [...order, ...columns.map(column => column.key).filter(key => !order.includes(key))],
          hidden: Array.isArray(saved.hidden) ? saved.hidden.filter(isColumnKey) : [],
          sort: isColumnKey(saved.sort?.key) ? { key: saved.sort.key, direction: saved.sort.direction === 1 ? 1 : -1 } : next.sort,
        };
      }
    } catch { /* Keep the default view when local preferences are unavailable. */ }
    setView(next);
    setLoadedKey(storageKey);
  }, [storageKey]);

  useEffect(() => {
    if (loadedKey !== storageKey) return;
    try { localStorage.setItem(storageKey, JSON.stringify(view)); } catch { /* Viewing remains available without local storage. */ }
  }, [view, loadedKey, storageKey]);

  const visible = view.order.filter(key => !view.hidden.includes(key));
  const sorted = [...rows].sort((a, b) => {
    const x = cellValue(a, view.sort.key), y = cellValue(b, view.sort.key);
    // Empty values remain at the end in either direction.
    if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
    const comparison = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "de", { numeric: true });
    return view.sort.direction * comparison || a.id - b.id;
  });
  const sortLabel = columns.find(column => column.key === view.sort.key)!.label;

  function sortBy(key: ColumnKey) {
    setView(current => ({ ...current, sort: { key, direction: current.sort.key === key && current.sort.direction === 1 ? -1 : 1 } }));
  }
  function moveColumn({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    setView(current => {
      const from = current.order.indexOf(active.id as ColumnKey);
      const to = current.order.indexOf(over.id as ColumnKey);
      return from < 0 || to < 0 ? current : { ...current, order: arrayMove(current.order, from, to) };
    });
  }

  return <section className="card min-w-0 overflow-hidden">
    <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
      <div>
        <h2 className="text-lg font-semibold text-primary">Buchungen</h2>
        <p className="mt-1 text-sm text-slate-500">{rows.length} {rows.length === 1 ? "Buchung" : "Buchungen"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3"><ExportControls endpoint={`/intern/kassenbuch/${bookId}/export`} columns={exportColumns({title:"Kassenbuch",columns:cashbookExportColumns,rows:[]})}/><DensityToggle value={density} onChange={setDensity} /><button type="button" className="btn-secondary" onClick={() => setSettingsOpen(true)}>Ansicht einstellen</button></div>
    </div>
    {balance && <dl className="grid gap-px border-t border-subtle bg-subtle sm:grid-cols-2 lg:grid-cols-4" aria-label="Kontostand">
      {[
        { label: "Anfangsbestand", value: balance.hasOpening ? formatCents(balance.opening) : "Nicht festgelegt", tone: balance.hasOpening ? "text-primary" : "text-muted", hint: "Übertrag aus dem Vorjahr, keine Buchung" },
        { label: "Einnahmen", value: `+ ${formatCents(balance.income)}`, tone: "text-success-700", hint: "Gebuchte Einnahmen" },
        { label: "Ausgaben", value: `− ${formatCents(balance.expense)}`, tone: "text-primary", hint: "Gebuchte Anweisungen" },
        { label: "Kontostand", value: formatCents(balance.balance), tone: balance.balance < 0 ? "text-danger-700" : "text-primary", hint: "Anfangsbestand + Einnahmen − Ausgaben" },
      ].map(item => <div key={item.label} className="bg-surface px-5 py-3"><dt className="text-xs font-medium text-muted">{item.label}</dt><dd className={`mt-0.5 text-lg font-semibold tabular-nums ${item.tone}`}>{item.value}</dd><dd className="text-xs text-muted">{item.hint}</dd></div>)}
    </dl>}
    <div className="border-y border-subtle bg-sunken/45 px-5 py-2 text-xs text-muted" aria-live="polite">
      Sortiert nach <span className="font-medium text-primary">{sortLabel}</span>, {view.sort.direction === 1 ? "aufsteigend" : "absteigend"}
    </div>
    {visible.length ? <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">Buchungen (Ausgaben und Einnahmen). Spaltenüberschriften anklicken, um die Sortierung zu ändern.</caption>
        <thead className="sticky top-0 z-10 bg-sunken/70">
          <tr>{visible.map(key => <th key={key} scope="col"
            aria-sort={view.sort.key === key ? view.sort.direction === 1 ? "ascending" : "descending" : "none"}
            className={`border-b border-default px-5 py-2.5 text-xs font-medium ${key === "amount" ? "text-right" : "text-left"}`}
          >
            <button type="button" onClick={() => sortBy(key)}
              aria-label={`${columns.find(column => column.key === key)!.label} sortieren`}
              className={`whitespace-nowrap rounded-sm outline-none hover:text-primary focus-visible:shadow-focus ${view.sort.key === key ? "text-primary" : "text-secondary"}`}
            >{columns.find(column => column.key === key)!.label}</button>
          </th>)}</tr>
        </thead>
        <tbody>{sorted.map(row => <tr key={row.id}
          onClick={event => {
            if ((event.target as HTMLElement).closest("a") || window.getSelection()?.toString()) return;
            const href = `/intern/kassenbuch/vorgang/${row.id}`;
            if (event.metaKey || event.ctrlKey) window.open(href, "_blank", "noopener,noreferrer");
            else router.push(href);
          }}
          className={`cursor-pointer outline-none has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[-2px] has-[:focus-visible]:outline-brand-500 ${hasOpenCashbookFlag(row) || invalidTitleIds.includes(row.id) ? "bg-danger-50 text-danger-800 hover:bg-danger-100" : "text-primary hover:bg-surface-hover"}`}
        >
          {visible.map(key => <td key={key} className={`border-b border-subtle px-5 ${density === "compact" ? "py-2" : "py-3"} align-top ${columnWidth(key)} ${key === "amount" ? `text-right font-medium tabular-nums ${row.kind === "income" && !hasOpenCashbookFlag(row) ? "text-success-700" : ""}` : ""} ${key === "bookingNumber" ? " text-small font-medium text-primary" : ""} ${key === "iban" ? "text-xs tabular-nums" : ""}`}>
            {hasOpenCashbookFlag(row) && key === visible[0] && <span className="mb-1 inline-flex h-5 items-center rounded-md bg-danger-100 px-1.5 text-xs font-semibold text-red-800">Als falsch markiert</span>}
            {invalidTitleIds.includes(row.id) && key === visible[0] && <span className="mb-1 inline-flex h-5 items-center rounded-md bg-danger-100 px-1.5 text-xs font-semibold text-red-800">Haushaltstitel fehlt im Haushaltsplan</span>}
            {key === visible[0] ? <Link href={`/intern/kassenbuch/vorgang/${row.id}`} aria-label={`Vorgang ${row.bookingNumber ?? row.data.number} öffnen`} className="block text-inherit no-underline outline-none hover:no-underline">{displayValue(row, key)}</Link> : key === "kind" ? <span className={`inline-flex h-5 items-center rounded-md px-1.5 text-xs font-semibold ${row.kind === "income" ? "bg-success-50 text-success-700 ring-1 ring-inset ring-success-200" : "bg-neutral-50 text-neutral-700 ring-1 ring-inset ring-neutral-200"}`}>{displayValue(row, key)}</span> : <span>{displayValue(row, key)}</span>}
          </td>)}
        </tr>)}</tbody>
      </table>
      {!rows.length && <p className="px-5 py-12 text-center text-sm text-muted">Noch keine Buchungen.</p>}
    </div> : <div className="space-y-3 px-5 py-8"><p className="text-sm text-slate-500">Alle Spalten sind ausgeblendet.</p><button type="button" className="btn-secondary" onClick={() => setView(current => ({ ...current, hidden: [] }))}>Spalten anzeigen</button></div>}

    <Modal portal manageFocus open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Ansicht einstellen" showCloseButton={false}
      headerActions={<button type="button" className="btn-secondary btn-sm" onClick={() => setSettingsOpen(false)}>Schließen</button>}
    >
      <div className="space-y-6">
        <p className="text-sm text-slate-500">Deine Ansicht wird automatisch gespeichert. Die Buchungsdaten bleiben unverändert.</p>
        <section className="space-y-3">
          <h3 className="font-semibold">Sortierung</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div><label className="label" htmlFor="ledger-sort-column">Sortieren nach</label><Select id="ledger-sort-column" ariaLabel="Sortieren nach" portal value={view.sort.key} options={columns.map(column => ({ value: column.key, label: column.label }))} onChange={key => { if (isColumnKey(key)) setView(current => ({ ...current, sort: { ...current.sort, key } })); }}/></div>
            <div><label className="label" htmlFor="ledger-sort-direction">Reihenfolge</label><Select id="ledger-sort-direction" ariaLabel="Sortierreihenfolge" portal value={String(view.sort.direction)} options={[{ value: "1", label: "Aufsteigend" }, { value: "-1", label: "Absteigend" }]} onChange={direction => setView(current => ({ ...current, sort: { ...current.sort, direction: direction === "1" ? 1 : -1 } }))}/></div>
          </div>
        </section>
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-semibold">Spalten und Reihenfolge</h3><button type="button" className="btn-secondary btn-sm" onClick={() => setView(current => ({ ...current, hidden: [] }))}>Alle anzeigen</button></div>
          <p className="text-sm text-slate-500">{visible.length} von {columns.length} Spalten sichtbar. Ziehe eine Spalte an den sechs Punkten nach oben oder unten, um die Reihenfolge zu ändern.</p>
          <DndContext sensors={columnSensors} collisionDetection={closestCenter} onDragEnd={moveColumn}
            accessibility={{ screenReaderInstructions: { draggable: "Drücke die Leertaste zum Aufnehmen, die Pfeiltasten zum Verschieben und erneut die Leertaste zum Ablegen. Mit Escape abbrechen." } }}
          >
            <SortableContext items={view.order} strategy={verticalListSortingStrategy}>
              <ul className="space-y-2" aria-label="Spaltenreihenfolge">
                {view.order.map(key => <SortableLedgerColumn key={key} columnKey={key}
                  label={columns.find(column => column.key === key)!.label}
                  checked={!view.hidden.includes(key)}
                  onToggle={checked => setView(current => ({ ...current, hidden: checked ? current.hidden.filter(value => value !== key) : [...current.hidden, key] }))}
                />)}
              </ul>
            </SortableContext>
          </DndContext>
        </section>
        <div className="border-t border-slate-200 pt-4"><button type="button" className="btn-secondary" onClick={() => setView(defaultView())}>Standardansicht wiederherstellen</button></div>
      </div>
    </Modal>
  </section>;
}
