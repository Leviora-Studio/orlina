// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { formatCents } from "@/lib/money";
import type { AntragRow } from "@/lib/finance-data";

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
}[] = [
  { key: "number", label: "Antragsnr." },
  { key: "budgetTitle", label: "Haushaltstitel" },
  { key: "title", label: "Titel" },
  { key: "applicant", label: "Antragsteller" },
  { key: "instructionDate", label: "Anweisung" },
  { key: "transferDate", label: "Überweisung" },
  { key: "approvedAmount", label: "Noch offen (maximal)", numeric: true, right: true },
  { key: "actualAmount", label: "Gezahlt", numeric: true, right: true },
];

export function AntraegeTable({ rows }: { rows: AntragRow[] }) {
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("number");
  const [dir, setDir] = useState<"asc" | "desc">("asc");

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

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setDir("asc");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input
          className="input sm:w-64"
          placeholder="Anträge durchsuchen …"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="text-xs text-muted">
          {visible.length} von {rows.length}
        </span>
      </div>

      <div className="overflow-x-auto rounded-xl border border-subtle">
        <table className="w-full text-sm">
          <thead className="bg-sunken/65">
            <tr className="border-b border-default text-left text-xs font-semibold text-secondary">
              {COLUMNS.map((col) => (
                <th
                  key={col.key}
                  className={`px-3 py-2.5 ${col.right ? "text-right" : ""}`}
                >
                  <button
                    type="button"
                    onClick={() => toggleSort(col.key)}
                    className="inline-flex items-center gap-1 uppercase hover:text-slate-700"
                    title="Sortieren"
                  >
                    {col.label}
                    <span className="text-[10px] text-muted">
                      <span className="sr-only">{sortKey === col.key ? (dir === "asc" ? "▲" : "▼") : "↕"}</span>{sortKey === col.key ? (dir === "asc" ? <Icon icon={ArrowUp} size={14} /> : <Icon icon={ArrowDown} size={14} />) : <Icon icon={ArrowUpDown} size={14} className="text-disabled" />}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} className="py-3 text-slate-500">
                  Keine passenden Anträge.
                </td>
              </tr>
            )}
            {visible.map((c) => (
              <tr key={c.id} className="border-b border-slate-100">
                <td className="py-2 pr-3 font-medium">
                  {c.number ? (
                    <Link
                      href={c.href ?? `/intern/card/${c.id}`}
                      className="text-brand-700 hover:underline"
                    >
                      {c.number}
                    </Link>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-2 pr-3">{c.breakdown?c.breakdown.map(r=><div key={r.title} className="min-h-7">{r.title}</div>):c.budgetTitle}</td>
                <td className="py-2 pr-3">
                  <Link
                    href={c.href ?? `/intern/card/${c.id}`}
                    className="text-brand-600 hover:underline"
                  >
                    {c.title}
                  </Link>
                </td>
                <td className="py-2 pr-3">{c.applicant || "—"}</td>
                <td className="py-2 pr-3">{c.instructionDate ?? "—"}</td>
                <td className="py-2 pr-3">{c.transferDate ?? "—"}</td>
                <td className="py-2 pr-3 text-right">
                  {c.breakdown?c.breakdown.map(r=><div className="min-h-7" key={r.title}>{formatCents(r.outstanding)}</div>):c.approvedAmount != null ? formatCents(c.approvedAmount) : "—"}
                </td>
                <td className="py-2 text-right">
                  {c.breakdown?c.breakdown.map(r=><div className="min-h-7" key={r.title}>{formatCents(r.paid)}</div>):c.actualAmount != null ? formatCents(c.actualAmount) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
