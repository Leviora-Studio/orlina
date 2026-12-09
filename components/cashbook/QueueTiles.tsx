// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { Modal } from "@/components/Modal";
import { Icon } from "@/components/ui/Icon";
import { formatCents } from "@/lib/money";

export type QueueRow = {
  id: number;
  bookingNumber: string | null;
  number: string;
  amount: number;
  budgetTitle: string;
  flagged: boolean;
  /** Booking number of the corrected entry, "" when unknown, null for originals. */
  correctionOf: string | null;
};
export type Queue = { title: string; rows: QueueRow[] };

/**
 * Work queues of a cashbook ("Zur Unterschrift vorgelegt" …) as compact tiles.
 * A click opens the entries in a centred dialog, like the drafts button.
 */
export function QueueTiles({ queues }: { queues: Queue[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const current = queues.find((queue) => queue.title === open) ?? null;

  return (
    <section aria-label="Arbeitskorb" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {queues.map((queue) => {
        const flagged = queue.rows.filter((row) => row.flagged).length;
        return (
          <button
            key={queue.title}
            type="button"
            onClick={() => setOpen(queue.title)}
            aria-haspopup="dialog"
            className={`card group flex min-w-0 items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors duration-fast hover:border-neutral-300 focus-visible:shadow-focus focus-visible:outline-none ${flagged ? "border-danger-200 bg-danger-50/40" : ""}`}
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-primary">{queue.title}</span>
              {flagged > 0 && (
                <span className="mt-0.5 flex items-center gap-1 text-small font-semibold text-red-800">
                  <Icon icon={TriangleAlert} size={14} />
                  Rücksprache erforderlich: {flagged}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${flagged ? "bg-danger-100 text-danger-800" : queue.rows.length ? "bg-brand-100 text-brand-800" : "bg-neutral-100 text-muted"}`}>
                {queue.rows.length}
              </span>
              <Icon icon={ChevronRight} size={16} className="text-disabled transition-colors duration-fast group-hover:text-secondary" />
            </span>
          </button>
        );
      })}
      <Modal portal manageFocus open={current !== null} onClose={() => setOpen(null)} title={current ? `${current.title} (${current.rows.length})` : ""}>
        {current && (
          <div className="space-y-2">
            {!current.rows.length && <p className="text-sm text-muted">Keine Einträge.</p>}
            {current.rows.map((row) => (
              <Link
                key={row.id}
                href={`/intern/kassenbuch/vorgang/${row.id}`}
                onClick={() => setOpen(null)}
                className={`block rounded-lg border px-3 py-2.5 text-sm transition-colors duration-fast ${row.flagged ? "border-red-200 bg-red-50 text-red-800 hover:border-red-600" : "border-subtle bg-surface hover:border-neutral-300 hover:bg-surface-hover"}`}
              >
                <strong className="block font-semibold tabular-nums text-primary">
                  {row.bookingNumber ? `${row.bookingNumber} · ` : ""}
                  {row.number}
                </strong>
                {row.flagged && <span className="mt-1 block font-semibold text-red-800">Als falsch markiert – Rücksprache erforderlich</span>}
                <span className="mt-0.5 block text-secondary">
                  <span className="tabular-nums">{formatCents(row.amount)}</span> · HT {row.budgetTitle}
                </span>
                {row.correctionOf !== null && <span className="mt-0.5 block text-small text-warning-800">Korrekturbuchung zu {row.correctionOf || "unbekannter Buchung"}</span>}
              </Link>
            ))}
          </div>
        )}
      </Modal>
    </section>
  );
}
