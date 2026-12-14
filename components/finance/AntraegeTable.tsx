// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { ArrowDown, ArrowUp, ArrowUpDown, FileText, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { formatCents } from "@/lib/money";
import type { AntragRow } from "@/lib/finance-data";
import type { ExportColumn } from "@/lib/export-selection";
import { ExportButtons } from "@/components/finance/ExportButtons";

type SortKey =
  | "number"
  | "budgetTitle"
  | "title"
  | "applicant"
  | "instructionDate"
  | "transferDate"
  | "approvedAmount"
  | "actualAmount";

const COLUMNS: {
  key: SortKey;
  label: string;
  numeric?: boolean;
  right?: boolean;
  /** Altfelder: nur anzeigen, wenn mindestens ein Antrag einen Wert hat. */
  optional?: boolean;
  width?: string;
}[] = [
  { key: "number", label: "Antragsnr.", width: "w-px" },
  { key: "budgetTitle", label: "Haushaltstitel", width: "w-px" },
  { key: "title", label: "Titel", width: "min-w-[16rem]" },
  { key: "applicant", label: "Antragsteller", width: "min-w-[10rem]" },
  { key: "instructionDate", label: "Anweisung", optional: true, width: "w-px" },
  { key: "transferDate", label: "Überweisung", optional: true, width: "w-px" },
  { key: "approvedAmount", label: "Noch offen (maximal)", numeric: true, right: true, width: "w-px" },
  { key: "actualAmount", label: "Gezahlt", numeric: true, right: true, width: "w-px" },
];

const Dash = () => <span className="text-disabled">—</span>;

/** ISO-Datum (JJJJ-MM-TT) deutsch anzeigen; andere Werte unverändert. */
function showDate(v: string | null) {
  if (!v) return <Dash />;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : v;
}

/** Ein Wert je Haushaltstitel; gleiche Zeilenhöhe in allen Spalten, damit Titel und Beträge fluchten. */
function Lines({ values }: { values: ReactNode[] }) {
  return <>{values.map((v, i) => <div key={i} className="min-h-6 whitespace-nowrap leading-6">{v}</div>)}</>;
}

/** Exportgruppen der Werkzeugleiste; hier im Client gerendert, damit jede Gruppe einen stabilen Key behält. */
export type AntraegeExport = { fbId: number; view: string; label: string; columns: ExportColumn[] };

/** Mobil untereinander: Bezeichnung links, Excel/PDF in festen Spalten rechts (bündig). */
const EXPORT_ROW = "grid w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 [&>p]:col-span-full sm:flex sm:w-auto sm:flex-wrap";

export function AntraegeTable({ rows, exports = [] }: { rows: AntragRow[]; exports?: AntraegeExport[] }) {
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("number");
  const [dir, setDir] = useState<"asc" | "desc">("asc");

  const columns = useMemo(
    () => COLUMNS.filter((c) => !c.optional || rows.some((r) => r[c.key] != null && r[c.key] !== "")),
    [rows],
  );

  const visible = useMemo(() => {
    const term = q.trim().toLowerCase();
    const filtered = term
      ? rows.filter((c) =>
          [c.number, c.budgetTitle, c.title, c.applicant, c.instructionDate, c.transferDate]
            .some((v) => (v ?? "").toLowerCase().includes(term)),
        )
      : rows;

    const numeric = COLUMNS.find((c) => c.key === sortKey)?.numeric;
    return [...filtered].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const aEmpty = av == null || av === "";
      const bEmpty = bv == null || bv === "";
      // Leere Werte immer ans Ende.
      if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1;
      const cmp = numeric
        ? (av as number) - (bv as number)
        : String(av).localeCompare(String(bv), "de", { numeric: true });
      return dir === "asc" ? cmp : -cmp;
    });
  }, [rows, q, sortKey, dir]);

  const totals = useMemo(() => {
    let open = 0, paid = 0, hasOpen = false, hasPaid = false;
    for (const c of visible) {
      if (c.breakdown) {
        for (const r of c.breakdown) { open += r.outstanding; paid += r.paid; }
        if (c.breakdown.length) { hasOpen = true; hasPaid = true; }
      } else {
        if (c.approvedAmount != null) { open += c.approvedAmount; hasOpen = true; }
        if (c.actualAmount != null) { paid += c.actualAmount; hasPaid = true; }
      }
    }
    return { open: hasOpen ? open : null, paid: hasPaid ? paid : null };
  }, [visible]);

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setDir("asc");
    }
  };

  const filtered = q.trim() !== "";
  const td = "px-4 align-top";

  return (
    <section className="card min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-72">
            <Icon icon={Search} size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="search"
              className="input pl-9"
              placeholder="Anträge durchsuchen …"
              aria-label="Anträge durchsuchen"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <span className="whitespace-nowrap text-small tabular-nums text-muted" aria-live="polite">
            {visible.length} von {rows.length}
          </span>
        </div>
        {exports.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {exports.map((e) => <ExportButtons key={e.view} fbId={e.fbId} view={e.view} columns={e.columns} label={e.label} className={EXPORT_ROW} />)}
          </div>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="border-t border-subtle">
          <EmptyState icon={FileText} title="Noch keine Anträge" description="Sobald Anträge Beträge auf diesem Konto einplanen oder gebucht werden, erscheinen sie hier." />
        </div>
      ) : visible.length === 0 ? (
        <div className="border-t border-subtle">
          <EmptyState
            compact
            icon={SearchX}
            title="Keine passenden Anträge."
            description="Kein Antrag passt zu deiner Suche."
            action={<button type="button" className="btn-secondary" onClick={() => setQ("")}>Suche zurücksetzen</button>}
          />
        </div>
      ) : (
        <div className="overflow-x-auto border-t border-subtle">
          <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
            <caption className="sr-only">Anträge. Spaltenüberschriften anklicken, um die Sortierung zu ändern.</caption>
            <thead className="bg-sunken/60">
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={sortKey === col.key ? (dir === "asc" ? "ascending" : "descending") : "none"}
                    className={`whitespace-nowrap border-b border-default px-4 py-2.5 text-xs font-medium ${col.width ?? ""} ${col.right ? "text-right" : ""}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={`group relative inline-flex items-center gap-1 rounded-sm outline-none transition-colors duration-fast hover:text-primary focus-visible:shadow-focus ${col.right ? "flex-row-reverse" : ""} ${sortKey === col.key ? "text-primary" : "text-secondary"}`}
                      title="Sortieren"
                    >
                      {col.label}
                      <span className="sr-only">{sortKey === col.key ? (dir === "asc" ? "▲" : "▼") : "↕"}</span>
                      {sortKey === col.key
                        ? <Icon icon={dir === "asc" ? ArrowUp : ArrowDown} size={14} className="text-brand-600" />
                        : <Icon icon={ArrowUpDown} size={14} className="text-disabled opacity-0 transition-opacity duration-fast group-hover:opacity-100 group-focus-visible:opacity-100" />}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((c) => {
                const href = c.href ?? `/intern/card/${c.id}`;
                const cell: Record<SortKey, ReactNode> = {
                  number: c.number ? (
                    <Link href={href} className="whitespace-nowrap font-medium tabular-nums text-primary hover:text-link hover:underline">{c.number}</Link>
                  ) : <Dash />,
                  budgetTitle: c.breakdown
                    ? <Lines values={c.breakdown.map((r) => r.title || "—")} />
                    : c.budgetTitle ? <span className="tabular-nums">{c.budgetTitle}</span> : <Dash />,
                  title: (
                    <Link href={href} className="font-medium text-primary hover:text-link hover:underline">{c.title}</Link>
                  ),
                  applicant: c.applicant || <Dash />,
                  instructionDate: showDate(c.instructionDate),
                  transferDate: showDate(c.transferDate),
                  approvedAmount: c.breakdown
                    ? <Lines values={c.breakdown.map((r) => formatCents(r.outstanding))} />
                    : c.approvedAmount != null ? formatCents(c.approvedAmount) : <Dash />,
                  actualAmount: c.breakdown
                    ? <Lines values={c.breakdown.map((r) => formatCents(r.paid))} />
                    : c.actualAmount != null ? formatCents(c.actualAmount) : <Dash />,
                };
                return (
                  <tr key={c.id} className="border-b border-subtle transition-colors duration-fast last:border-b-0 hover:bg-surface-hover">
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`${td} ${col.width ?? ""} ${
                          col.right
                            ? "whitespace-nowrap text-right tabular-nums text-primary"
                            : col.key === "title"
                              ? ""
                              : col.key === "applicant"
                                ? "text-secondary"
                                : "whitespace-nowrap text-secondary"
                        } ${c.breakdown && (col.key === "budgetTitle" || col.right) ? "py-2.5" : "py-3"}`}
                      >
                        {cell[col.key]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t border-default bg-sunken/45 font-semibold text-primary">
                <td colSpan={columns.length - 2} className="px-4 py-3">
                  {filtered ? `Summe der ${visible.length} gefundenen Anträge` : "Summe"}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{totals.open != null ? formatCents(totals.open) : <Dash />}</td>
                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{totals.paid != null ? formatCents(totals.paid) : <Dash />}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
