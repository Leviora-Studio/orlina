// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { DescriptionList } from "@/components/ui/DescriptionList";
import { resolutionState } from "@/lib/resolutions/query";
import type { Resolution } from "@/lib/db/schema";
import { ResolutionStatePill } from "./ResolutionStatePill";

const de = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : null);
const missing = <span className="text-disabled">—</span>;

export function votesText(row: Pick<Resolution, "votesYes" | "votesNo" | "votesAbstain">): string | null {
  if (row.votesYes == null && row.votesNo == null && row.votesAbstain == null) return null;
  return `${row.votesYes ?? "–"} dafür · ${row.votesNo ?? "–"} dagegen · ${row.votesAbstain ?? "–"} ${row.votesAbstain === 1 ? "Enthaltung" : "Enthaltungen"}`;
}

/**
 * Öffentliche Angaben eines Beschlusses (öffentliche Seite und internes Gesamtregister).
 * Interne Notizen und die Sitzungsverknüpfung erscheinen hier nie; die Sitzung nur als
 * gespeicherte Angabe.
 */
export function ResolutionDetail({ resolution, registerName, meeting, extra }: {
  resolution: Resolution;
  registerName: string;
  /** Optional ersetzt (intern: Link zur Sitzung). */
  meeting?: ReactNode;
  extra?: { label: string; value: ReactNode }[];
}) {
  const votes = votesText(resolution);
  return (
    <div className="space-y-5">
      <section className="card space-y-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <ResolutionStatePill state={resolutionState(resolution)} row={resolution} />
        </div>
        <DescriptionList items={[
          { label: "Beschlussnummer", value: <span className="tabular-nums">{resolution.number}</span> },
          { label: "Unterregister", value: registerName },
          { label: "Beschlussdatum", value: de(resolution.decidedOn) ?? missing },
          { label: "Sitzung", value: meeting ?? resolution.meetingLabel ?? missing },
          { label: "Abstimmung", value: votes ?? missing },
          { label: "In Kraft ab", value: de(resolution.effectiveFrom) ?? (resolution.decidedOn ? "Mit Beschlussfassung" : missing) },
          ...(resolution.repealedOn ? [{ label: "Außer Kraft ab", value: de(resolution.repealedOn)! }] : []),
          ...(resolution.repealNote ? [{ label: "Hinweis zur Aufhebung", value: <span className="whitespace-pre-wrap">{resolution.repealNote}</span> }] : []),
          ...(extra ?? []),
        ]} />
      </section>
      <section className="card p-5 sm:p-6">
        <h2 className="text-base font-semibold text-primary">Beschlusstext</h2>
        <div className="mt-3 max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-primary">{resolution.body}</div>
      </section>
    </div>
  );
}
