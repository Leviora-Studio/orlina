// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { ChevronLeft, ChevronRight, EyeOff, Scale } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { resolutionState, type ResolutionFilters, type ResolutionListRow } from "@/lib/resolutions/query";
import { ResolutionStatePill } from "./ResolutionStatePill";

const de = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : null);

function excerpt(text: string, length = 220): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1).trimEnd()} …` : flat;
}

/** Aktuelle Filter als Query-String, optional mit geänderter Seite. */
export function filterQuery(filters: ResolutionFilters, overrides: { page?: number } = {}): string {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status !== "active") params.set("status", filters.status);
  if (filters.sort !== "decided_desc") params.set("sort", filters.sort);
  if (filters.year) params.set("jahr", String(filters.year));
  if (filters.visibility !== "all") params.set("sichtbarkeit", filters.visibility);
  if (filters.registerIds) {
    params.set("rf", "1");
    for (const id of filters.registerIds) params.append("r", String(id));
  }
  const page = overrides.page ?? filters.page;
  if (page > 1) params.set("seite", String(page));
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * Ergebnisliste: auf breiten Bildschirmen als Tabelle, darunter als Listenkarten
 * (DESIGN.md §6.6). `showRegister` blendet die Spalte „Unterregister“ ein,
 * `showVisibility` markiert nicht öffentliche Beschlüsse (nur intern).
 */
export function ResolutionList({
  rows, total, page, pages, filters, basePath, detailHref, showRegister, showVisibility, emptyText,
}: {
  rows: ResolutionListRow[];
  total: number;
  page: number;
  pages: number;
  filters: ResolutionFilters;
  basePath: string;
  detailHref: (row: ResolutionListRow) => string;
  showRegister: boolean;
  showVisibility?: boolean;
  emptyText: string;
}) {
  if (rows.length === 0) {
    return (
      <div className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-muted"><Icon icon={Scale} size={20} /></span>
        <p className="text-sm text-muted">{emptyText}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-small text-muted" aria-live="polite">{total === 1 ? "1 Beschluss" : `${total} Beschlüsse`}{pages > 1 ? ` · Seite ${page} von ${pages}` : ""}</p>

      <div className="card hidden overflow-hidden md:block">
        <table className="w-full text-sm">
          <thead className="border-b border-default bg-sunken/65 text-left text-xs font-semibold text-secondary">
            <tr>
              <th scope="col" className="h-10 w-px whitespace-nowrap px-4 font-medium">Nummer</th>
              <th scope="col" className="h-10 px-4 font-medium">Beschluss</th>
              {showRegister && <th scope="col" className="h-10 w-px whitespace-nowrap px-4 font-medium">Unterregister</th>}
              <th scope="col" className="h-10 w-px whitespace-nowrap px-4 font-medium">Beschlussdatum</th>
              <th scope="col" className="h-10 w-px whitespace-nowrap px-4 font-medium">Gültigkeit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="relative border-b border-subtle align-top transition-colors duration-fast last:border-0 hover:bg-surface-hover has-[a:focus-visible]:outline has-[a:focus-visible]:outline-2 has-[a:focus-visible]:-outline-offset-2 has-[a:focus-visible]:outline-brand-500">
                <td className="whitespace-nowrap px-4 py-3 text-small font-semibold tabular-nums text-brand-700">
                  <Link href={detailHref(row)} className="after:absolute after:inset-0 focus-visible:outline-none">{row.number}</Link>
                </td>
                <td className="min-w-0 px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="min-w-0 break-words font-semibold text-primary">{row.title}</span>
                    {showVisibility && !row.isPublic && <Badge tone="locked" icon={EyeOff}>Nicht öffentlich</Badge>}
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-small text-secondary">{excerpt(row.body)}</p>
                  {row.meetingLabel && <p className="mt-1 line-clamp-1 text-xs text-muted">Sitzung: {row.meetingLabel}</p>}
                </td>
                {showRegister && <td className="px-4 py-3 text-small text-secondary"><span className="block max-w-[15rem] truncate" title={row.registerName}>{row.registerName}</span></td>}
                <td className="whitespace-nowrap px-4 py-3 text-small tabular-nums text-secondary">{de(row.decidedOn) ?? <span className="text-disabled">—</span>}</td>
                <td className="whitespace-nowrap px-4 py-3"><ResolutionStatePill state={resolutionState(row)} row={row} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="card divide-y divide-subtle md:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <Link href={detailHref(row)} className="block space-y-1 px-4 py-3 hover:bg-surface-hover focus-visible:shadow-focus focus-visible:outline-none">
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 truncate text-small font-semibold tabular-nums text-brand-700">{row.number}</span>
                <ResolutionStatePill state={resolutionState(row)} row={row} />
              </span>
              <span className="block break-words font-semibold text-primary">{row.title}</span>
              <span className="line-clamp-2 text-small text-secondary">{excerpt(row.body, 160)}</span>
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs text-muted">
                <span className="tabular-nums">{[de(row.decidedOn), showRegister ? row.registerName : null].filter(Boolean).join(" · ")}</span>
                {showVisibility && !row.isPublic && <Badge tone="locked" icon={EyeOff}>Nicht öffentlich</Badge>}
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {pages > 1 && (
        <nav aria-label="Seiten" className="flex items-center justify-between gap-3">
          {page > 1 ? <Link className="btn-secondary" href={`${basePath}${filterQuery(filters, { page: page - 1 })}`}><Icon icon={ChevronLeft} />Vorherige</Link> : <span />}
          <span className="text-small text-muted">Seite {page} von {pages}</span>
          {page < pages ? <Link className="btn-secondary" href={`${basePath}${filterQuery(filters, { page: page + 1 })}`}>Nächste<Icon icon={ChevronRight} /></Link> : <span />}
        </nav>
      )}
    </div>
  );
}
