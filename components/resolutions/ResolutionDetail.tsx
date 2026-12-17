// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ReactNode } from "react";
import { clsx } from "clsx";
import { CircleSlash } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { resolutionState, type PublicResolution } from "@/lib/resolutions/query";
import type { Resolution } from "@/lib/db/schema";

export const formatResolutionDate = (iso: string | null) => (iso ? iso.split("-").reverse().join(".") : null);
const de = formatResolutionDate;
const missing = <span className="text-disabled">—</span>;

export function votesText(row: Pick<Resolution, "votesYes" | "votesNo" | "votesAbstain">): string | null {
  if (row.votesYes == null && row.votesNo == null && row.votesAbstain == null) return null;
  return `${row.votesYes ?? "–"} dafür · ${row.votesNo ?? "–"} dagegen · ${row.votesAbstain ?? "–"} ${row.votesAbstain === 1 ? "Enthaltung" : "Enthaltungen"}`;
}

function Votes({ row }: { row: Pick<Resolution, "votesYes" | "votesNo" | "votesAbstain"> }) {
  const text = votesText(row);
  if (!text) return missing;
  const parts: [string, number | null][] = [["Dafür", row.votesYes], ["Dagegen", row.votesNo], [row.votesAbstain === 1 ? "Enthaltung" : "Enthaltungen", row.votesAbstain]];
  return (
    <>
      <span className="sr-only">{text}</span>
      <span className="mt-1 grid grid-cols-3 gap-1.5" aria-hidden>
        {parts.map(([label, value]) => (
          <span key={label} className="rounded-lg bg-neutral-50 px-2 py-1.5 text-center ring-1 ring-inset ring-neutral-200/80">
            <span className="block text-base font-semibold leading-tight tabular-nums text-primary">{value ?? "–"}</span>
            <span className="block truncate text-2xs text-muted">{label}</span>
          </span>
        ))}
      </span>
    </>
  );
}

type Fact = { label: string; value: ReactNode; wide?: boolean };

/**
 * Beschlussansicht (öffentliche Seite, internes Gesamtregister, Unterregister): der
 * Beschlusstext steht im Vordergrund, die Angaben kompakt daneben (mobil darunter).
 * Interne Notizen und die Sitzungsverknüpfung erscheinen hier nie von selbst; die
 * Sitzung nur als gespeicherte Angabe, außer die Seite ersetzt sie (`meeting`).
 * `children` folgen dem Beschlusstext (z. B. interne Notiz), `aside` den Angaben,
 * `secondary` steht mobil zuletzt (z. B. Verlauf).
 */
export function ResolutionDetail({ resolution, registerName, meeting, extra, children, aside, secondary }: {
  resolution: PublicResolution;
  registerName: string;
  /** Optional ersetzt (intern: Link zur Sitzung). */
  meeting?: ReactNode;
  extra?: Fact[];
  children?: ReactNode;
  aside?: ReactNode;
  /** Nachrangiges unter dem Beschlusstext (z. B. Verlauf); mobil erst nach den Angaben. */
  secondary?: ReactNode;
}) {
  const state = resolutionState(resolution);
  const facts: Fact[] = [
    { label: "Beschlussdatum", value: <span className="tabular-nums">{de(resolution.decidedOn) ?? missing}</span> },
    { label: "In Kraft ab", value: de(resolution.effectiveFrom) ?? (resolution.decidedOn ? "Mit Beschlussfassung" : missing) },
    ...(resolution.repealedOn ? [{ label: "Außer Kraft ab", value: <span className="tabular-nums">{de(resolution.repealedOn)}</span>, wide: true }] : []),
    { label: "Sitzung", value: meeting ?? resolution.meetingLabel ?? missing, wide: true },
    { label: "Abstimmung", value: <Votes row={resolution} />, wide: true },
    { label: "Beschlussnummer", value: <span className="tabular-nums">{resolution.number}</span>, wide: true },
    { label: "Unterregister", value: registerName, wide: true },
    ...(extra ?? []),
  ];
  // Mobil (über `order`): Beschlusstext · Angaben · Verlauf; ab lg: Text und Verlauf
  // links, Angaben rechts über beide Zeilen (die zweite Zeile nimmt überschüssige Höhe
  // auf). Die Seitenspalte ist bewusst nicht sticky und steht im DOM zuletzt: Dialoge
  // darin (Gültigkeit, Löschen) liegen sonst in einem eigenen Stapelkontext und würden
  // vom Verlauf bzw. der Navigation überdeckt.
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr] lg:gap-x-6">
      <div className="order-1 min-w-0 space-y-5 lg:order-none lg:col-start-1 lg:row-start-1">
        {resolution.repealedOn && (state === "repealed" || resolution.repealNote) && (
          <div className="flex gap-3 rounded-xl border border-default bg-sunken/60 px-4 py-3 text-sm">
            <Icon icon={CircleSlash} size={18} className="mt-0.5 shrink-0 text-muted" />
            <div className="min-w-0">
              <p className="font-medium text-primary">{state === "repealed" ? `Dieser Beschluss ist seit ${de(resolution.repealedOn)} außer Kraft.` : `Dieser Beschluss tritt am ${de(resolution.repealedOn)} außer Kraft.`}</p>
              {resolution.repealNote && <p className="mt-0.5 whitespace-pre-wrap break-words text-secondary"><span className="sr-only">Hinweis zur Aufhebung: </span>{resolution.repealNote}</p>}
            </div>
          </div>
        )}
        <section className="card p-5 sm:p-7" aria-labelledby="resolution-body-title">
          <h2 id="resolution-body-title" className="text-xs font-semibold uppercase tracking-wide text-muted">Beschlusstext</h2>
          <div className="mt-3 max-w-prose whitespace-pre-wrap break-words text-base leading-7 text-primary">{resolution.body}</div>
        </section>
        {children}
      </div>
      {secondary && <div className="order-3 min-w-0 space-y-5 lg:order-none lg:col-start-1 lg:row-start-2 lg:self-start">{secondary}</div>}
      <aside className="order-2 min-w-0 space-y-4 lg:order-none lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-start">
        <section className="card p-5" aria-labelledby="resolution-facts-title">
          <h2 id="resolution-facts-title" className="text-small font-semibold text-primary">Angaben</h2>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3.5">
            {facts.map((fact) => (
              <div key={fact.label} className={clsx("min-w-0", fact.wide && "col-span-2")}>
                <dt className="text-xs font-medium text-muted">{fact.label}</dt>
                <dd className="mt-0.5 break-words text-sm text-primary">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        {aside}
      </aside>
    </div>
  );
}
