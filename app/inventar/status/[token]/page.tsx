// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { Check } from "lucide-react";
import { notFound } from "next/navigation";
import {
  getConfirmedQuantity,
  getLoanByToken,
  getLoanCardProgress,
  PENDING_LOAN_STATUSES,
} from "@/lib/inventory-loans";
import { getInventoryItemById } from "@/lib/inventory-items";
import { listLoanAttachments } from "@/lib/inventory-attachments";
import { PublicContractSection } from "@/components/inventory/PublicContractSection";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ScrollToTop } from "@/components/ScrollToTop";
import { StatusLinkBox } from "@/components/StatusLinkBox";
import { publicBaseUrl } from "@/lib/public-api";
import { withdrawRequestAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Anfrage-Status — Inventar",
  // Tokengebundene Seite: nicht in Suchmaschinen aufnehmen (geheimer Link).
  robots: { index: false, follow: false },
};

const STATUS: Record<string, { label: string; cls: string; hint: string }> = {
  requested: {
    label: "Angefragt – wird geprüft",
    cls: "bg-blue-50 text-blue-700",
    hint: "Deine Anfrage liegt zur Prüfung vor. Du wirst über das weitere Vorgehen informiert.",
  },
  contract_provided: {
    label: "Vertrag bereitgestellt",
    cls: "bg-blue-50 text-blue-700",
    hint: "Der Leihvertrag steht unten zum Herunterladen bereit. Bitte unterschreibe ihn und lade den Scan wieder hoch.",
  },
  contract_signed: {
    label: "Vertrag unterschrieben – wird geprüft",
    cls: "bg-blue-50 text-blue-700",
    hint: "Danke! Dein unterschriebener Vertrag liegt vor und wird geprüft.",
  },
  active: {
    label: "Angenommen – ausgeliehen",
    cls: "bg-emerald-50 text-emerald-700",
    hint: "Deine Anfrage wurde angenommen.",
  },
  returned: {
    label: "Abgeschlossen / zurückgegeben",
    cls: "bg-slate-100 text-slate-600",
    hint: "Dieser Vorgang ist abgeschlossen.",
  },
  rejected: {
    label: "Leider abgelehnt",
    cls: "bg-red-50 text-red-700",
    hint: "Deine Anfrage wurde leider abgelehnt.",
  },
  withdrawn: {
    label: "Zurückgezogen",
    cls: "bg-slate-100 text-slate-600",
    hint: "Du hast diese Anfrage zurückgezogen.",
  },
};

function fmtDate(s: string | null): string | null {
  if (!s) return null;
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}

export default async function InventoryRequestStatusPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const loan = await getLoanByToken(token);
  if (!loan) notFound();
  const item = await getInventoryItemById(loan.itemId);

  const loanDocs = await listLoanAttachments(loan.id);
  const provided = loanDocs
    .filter(
      (d) =>
        d.uploadedBy != null &&
        (d.kind === "loan_contract" || d.kind === "loan_request"),
    )
    .map((d) => ({
      id: d.id,
      filename: d.filename,
      kind: d.kind,
      mime: d.mime,
    }));
  const signed = loanDocs
    .filter((d) => d.uploadedBy == null && d.kind === "loan_contract")
    .map((d) => ({ id: d.id, filename: d.filename, mime: d.mime }));

  const s = STATUS[loan.status] ?? STATUS.requested;
  const pending = (PENDING_LOAN_STATUSES as readonly string[]).includes(
    loan.status,
  );
  const from = fmtDate(loan.startDate);
  const to = fmtDate(loan.endDate);

  // Stückzahl-Anfrage: angefragte Menge immer zeigen, bestätigte erst nach der
  // Bestätigung (Ausleihe läuft/abgeschlossen).
  const confirmedQty = await getConfirmedQuantity(loan.id);
  const isQuantity = loan.requestedQuantity > 1 || confirmedQty > 1;
  const showConfirmed =
    loan.status === "active" || loan.status === "returned";

  // Aufgabentracking: bei verknüpfter Karte die Board-Spalten als Status zeigen.
  // Abgelehnt/zurückgezogen sind Vorgangs-Endzustände (nicht auf dem Board).
  const terminal = loan.status === "rejected" || loan.status === "withdrawn";
  // Vertrags-Bereich bleibt sichtbar, solange der Vorgang nicht abgelehnt/
  // zurückgezogen ist UND es etwas zu zeigen/tun gibt — auch während („in
  // Ausleihe") und nach der Ausleihe, damit der Entleiher die Verträge weiter
  // einsehen kann. Nicht mehr nur an loan.status ∈ pending gekoppelt.
  const showContract =
    !terminal && (pending || provided.length > 0 || signed.length > 0);
  const progress =
    loan.cardId && !terminal ? await getLoanCardProgress(loan.cardId) : null;
  const currentIndex = progress
    ? progress.columns.findIndex((c) => c.id === progress.currentStatusId)
    : -1;
  // Ist der aktuelle Schritt der letzte (z. B. „Zurückgegeben"), gilt der
  // Vorgang als abgeschlossen → grüner Haken statt Nummer (überall ein Haken).
  const atEnd = progress != null && currentIndex === progress.columns.length - 1;

  return (
    // Etwas breiter (wie die Antrags-Statusseite): der Status-Link oben soll
    // nicht auf drei Zeilen umbrechen.
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10"><div className="max-w-public">
      <LiveRefresh src={`/api/inventar/status/${token}/stream`} />
      <ScrollToTop />

      {/* Gleiches Verfahren wie beim Antrag: Der Status-Link steht ganz oben,
          ist größer gesetzt als der Hinweis und direkt kopierbar. Eine
          Eingangsbestätigung als PDF gibt es für Ausleihen nicht. */}
      <StatusLinkBox
        link={`${publicBaseUrl()}/inventar/status/${token}`}
        subject="deine Anfrage"
      />

      <h1 className="mt-8 text-2xl font-bold text-primary">Status deiner Anfrage</h1>

      <div className="card mt-6 space-y-4 p-6">
        <div>
          <div className="text-xs text-muted">
            Gegenstand
          </div>
          <div className="font-semibold text-primary">
            {item?.name ?? "—"}
          </div>
        </div>

        {progress ? (
          <div>
            <div className="text-xs text-muted">
              Status
            </div>
            <ol className="mt-2 space-y-2">
              {progress.columns.map((c, i) => {
                const done = i < currentIndex;
                const current = i === currentIndex;
                // Erledigt-Optik (grüner Haken) auch für den aktuellen Schritt,
                // wenn er der letzte ist (Vorgang abgeschlossen).
                const completed = done || (current && atEnd);
                return (
                  <li key={c.id} className="flex items-center gap-2.5 text-sm">
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                        completed
                          ? "bg-brand-600 text-white"
                          : current
                            ? "bg-surface text-brand-700 ring-2 ring-brand-600"
                            : "bg-neutral-100 text-muted"
                      }`}
                    >
                      {completed ? <Icon icon={Check} size={14} /> : i + 1}
                    </span>
                    <span
                      className={
                        current
                          ? "font-semibold text-slate-800"
                          : done
                            ? "text-slate-500"
                            : "text-slate-400"
                      }
                    >
                      {c.name}
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : (
          <div>
            <span
              className={`inline-flex h-7 items-center rounded-md px-3 text-sm font-medium ${s.cls}`}
            >
              {s.label}
            </span>
            <p className="mt-2 text-sm text-secondary">{s.hint}</p>
          </div>
        )}

        {loan.borrowerNote && (
          <div className="rounded-lg border border-warning-200 bg-warning-50 p-3.5">
            <div className="text-xs font-medium text-amber-700">
              Hinweise zur Ausleihe
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {loan.borrowerNote}
            </p>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
          <div>
            <dt className="text-xs text-muted">
              Entleiher
            </dt>
            <dd className="text-slate-800">{loan.borrower}</dd>
          </div>
          {isQuantity && (
            <div>
              <dt className="text-xs text-muted">
                Angefragte Stückzahl
              </dt>
              <dd className="text-slate-800">
                {loan.requestedQuantity} Stück
                {showConfirmed && (
                  <span className="ml-2 inline-flex h-6 items-center rounded-md bg-success-50 px-2 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200">
                    {confirmedQty} bestätigt
                  </span>
                )}
              </dd>
            </div>
          )}
          {(from || to) && (
            <div>
              <dt className="text-xs text-muted">
                Zeitraum
              </dt>
              <dd className="text-slate-800">
                {from ?? "?"} – {to ?? "?"}
              </dd>
            </div>
          )}
          {loan.purpose && (
            <div className="col-span-2">
              <dt className="text-xs text-muted">
                Verwendungsort / Zweck
              </dt>
              <dd className="text-slate-800">{loan.purpose}</dd>
            </div>
          )}
        </dl>

        {pending && (
          <form
            action={withdrawRequestAction.bind(null, token)}
            className="border-t border-slate-100 pt-4"
          >
            <button
              type="submit"
              className="text-sm font-medium text-red-600 hover:underline"
            >
              Anfrage zurückziehen
            </button>
          </form>
        )}
      </div>

      {showContract && (
        <PublicContractSection
          token={token}
          status={loan.status}
          provided={provided}
          signed={signed}
        />
      )}
    </div></main>
  );
}
