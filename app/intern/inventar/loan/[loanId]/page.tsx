// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import { ArrowRight } from "lucide-react";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canEditInventoryBoard, requireInventoryBoardAccess } from "@/lib/inventory";
import { getInventoryItemById } from "@/lib/inventory-items";
import {
  getAddableGroupUnits,
  getConfirmedQuantity,
  getLoanById,
  getLoanItems,
  getLoanCardProgress,
} from "@/lib/inventory-loans";
import { listLoanAttachments } from "@/lib/inventory-attachments";
import { toClientInventoryAttachment } from "@/lib/inventory-attachment-kinds";
import { getVisibleInventoryFieldKeys } from "@/lib/inventory-fields";
import {
  loanStageClass,
  loanStageLabel,
} from "@/lib/inventory-loan-stage";
import { SubmitButton } from "@/components/SubmitButton";
import { LoanContractUpload } from "@/components/inventory/LoanContractUpload";
import { BorrowerNoteForm } from "@/components/inventory/BorrowerNoteForm";
import { LoanQuantityEditor } from "@/components/inventory/LoanQuantityEditor";
import { LoanColumnSelect } from "@/components/inventory/LoanColumnSelect";
import {
  approveLoanAction,
  deleteLoanConfirmedAction,
  rejectLoanAction,
  returnLoanAction,
} from "../../item/[itemId]/actions";

const PENDING = ["requested", "contract_provided", "contract_signed"];

function fmtDate(s: string | null): string | null {
  if (!s) return null;
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}

export default async function InventoryLoanPage({
  params,
}: {
  params: Promise<{ loanId: string }>;
}) {
  // Anmeldung vor jeder Abfrage; fehlende und fremde Vorgänge ergeben 404.
  await requireUser();
  const { loanId } = await params;
  // getLoanById liefert den öffentlichen Status-Token (inventory_loans.token) bewusst
  // nicht: Sonst könnte das Gremium im Namen des Entleihers handeln.
  const loan = await getLoanById(Number(loanId));
  if (!loan) notFound();
  const item = await getInventoryItemById(loan.itemId);
  if (!item) notFound();
  const { user, board } = await requireInventoryBoardAccess(item.boardId);
  // Gruppenzugehörigkeit ist ein ausblendbares Feld: Ohne sichtbares Feld „Gruppe“ werden
  // weder Gruppenmitglieder angeboten noch Stücke einer Gruppe ergänzt.
  const visible = await getVisibleInventoryFieldKeys(board.id);
  const isGroupLoan = item.groupName != null && visible.has("group");
  const [canEdit, allDocs, rawLoanItems, confirmedQty, rawAddableUnits, cardProgress] =
    await Promise.all([
      canEditInventoryBoard(user, board),
      listLoanAttachments(loan.id),
      getLoanItems(loan.id),
      getConfirmedQuantity(loan.id),
      isGroupLoan ? getAddableGroupUnits(loan.id) : Promise.resolve([]),
      // Aufgabentracking: verknüpfte Karte → Aktionen laufen über das Kanban-Board.
      loan.cardId ? getLoanCardProgress(loan.cardId) : Promise.resolve(null),
    ]);
  // Studierendenausweis (öffentliche Anfrage) getrennt ausweisen — er ist ein
  // Ausweisdokument und wird NICHT im Vertrags-Bereich geführt.
  const studentCards = allDocs.filter((d) => d.kind === "student_card");
  const docs = allDocs.filter((d) => d.kind !== "student_card").map(toClientInventoryAttachment);
  // Ausgeblendete Inventarnummern auch im Mengen-Editor (Client-Props) maskieren.
  const showNumber = visible.has("number");
  const loanItems = rawLoanItems.map((it) => ({ ...it, number: showNumber ? it.number : null }));
  const addableUnits = rawAddableUnits.map((it) => ({ ...it, number: showNumber ? it.number : null }));
  // Stückzahl-Vorgang (Gruppe): angefragte vs. bestätigte Menge + Anpassung.
  // Mengen-Gegenstand (eine Nummer, mehrere Einheiten): feste Menge, kein Editor.
  const isBulkLoan = !isGroupLoan && item.quantity > 1;
  const confirmedLabel =
    loan.status === "active" || loan.status === "returned"
      ? "Bestätigte Stückzahl"
      : "Zugeordnete Stückzahl";
  const pending = PENDING.includes(loan.status);
  const from = fmtDate(loan.startDate);
  const to = fmtDate(loan.endDate);
  const detail: { label: string; value: string }[] = [
    { label: "Entleiher", value: loan.borrower },
  ];
  if (loan.borrowerEmail)
    detail.push({ label: "E-Mail", value: loan.borrowerEmail });
  if (from || to)
    detail.push({ label: "Zeitraum", value: `${from ?? "?"} – ${to ?? "?"}` });
  if (loan.purpose)
    detail.push({ label: "Verwendungsort / Zweck", value: loan.purpose });
  if (isBulkLoan)
    detail.push({ label: "Menge", value: `${loan.requestedQuantity} Stück` });

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Breadcrumbs className="mb-2" items={[{ label: "Inventar", href: "/intern/inventar" }, { label: board.name, href: `/intern/inventar/${board.id}` }, { label: item.name || "Gegenstand", href: `/intern/inventar/item/${item.id}` }, { label: `Vorgang: ${loan.borrower}` }]} />
        <h1 className="flex flex-wrap items-center gap-2.5 text-2xl font-bold text-primary">
          Vorgang: {loan.borrower}
          <span
            className={`inline-flex h-6 items-center whitespace-nowrap rounded-full px-2.5 text-xs font-medium ${loanStageClass(loan.status)}`}
          >
            {loanStageLabel(loan.status)}
          </span>
        </h1>
      </div>

      <div className="card p-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {detail.map((d) => (
            <div key={d.label} className="min-w-0">
              <dt className="text-xs font-medium text-muted">
                {d.label}
              </dt>
              <dd className="mt-1 break-words text-sm text-primary">{d.value}</dd>
            </div>
          ))}
        </dl>

        {/* Aufgabentracking: verknüpfte Karte → Spalte direkt hier umstellen
            (Schalter) ODER auf dem Board per Drag&Drop verschieben. */}
        {cardProgress && loan.cardId && (
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-subtle pt-4">
            <div className="text-sm max-sm:w-full">
              <span className="text-xs font-medium text-muted">
                Aktuelle Spalte
              </span>
              <div className="mt-1">
                {canEdit ? <LoanColumnSelect
                  cardId={loan.cardId}
                  columns={cardProgress.columns}
                  current={cardProgress.currentStatusId}
                /> : <span>{cardProgress.columns.find(c => c.id === cardProgress.currentStatusId)?.name}</span>}
              </div>
            </div>
            <Link
              href={`/intern/board/${cardProgress.boardId}`}
              className="btn-secondary max-sm:w-full"
            >
              Auf dem Board bearbeiten <Icon icon={ArrowRight} />
            </Link>
          </div>
        )}

        {/* Aktionen je nach Status — nur ohne Aufgabentracking (sonst Board) */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-subtle pt-4">
          {canEdit && !cardProgress && pending && (
            <>
              {loan.status === "contract_signed" ? (
                <form action={approveLoanAction}>
                  <input type="hidden" name="loanId" value={loan.id} />
                  <SubmitButton className="btn-primary">Annehmen</SubmitButton>
                </form>
              ) : (
                <span className="text-sm text-muted">
                  Annehmen ist möglich, sobald der unterschriebene Vertrag
                  vorliegt.
                </span>
              )}
              <form action={rejectLoanAction}>
                <input type="hidden" name="loanId" value={loan.id} />
                <SubmitButton className="btn-danger-outline">
                  Ablehnen
                </SubmitButton>
              </form>
            </>
          )}
          {canEdit && !cardProgress && loan.status === "active" && (
            <form action={returnLoanAction}>
              <input type="hidden" name="loanId" value={loan.id} />
              <SubmitButton className="btn-secondary">
                Rückgabe erfolgt
              </SubmitButton>
            </form>
          )}
          {canEdit && <DeleteConfirm action={deleteLoanConfirmedAction.bind(null,loan.id)} wordInModal recycleBin={false} compact buttonLabel="Vorgang löschen" buttonClassName="btn-ghost text-muted hover:bg-danger-50 hover:text-danger-700" title="Leihvorgang endgültig löschen" message="Der Leihvorgang und seine Tracking-Karte werden endgültig gelöscht. Diese Aktion kann nicht rückgängig gemacht werden."/>}
        </div>
      </div>

      {/* Stückzahl-Vorgang: angefragte vs. bestätigte Menge + Anpassung */}
      {isGroupLoan && (
        <LoanQuantityEditor
            canEdit={canEdit}
          loanId={loan.id}
          requested={loan.requestedQuantity}
          confirmed={confirmedQty}
          confirmedLabel={confirmedLabel}
          items={loanItems}
          addable={addableUnits}
        />
      )}

      {/* Studierendenausweis der öffentlichen Anfrage — rein intern, nie über
          den öffentlichen Status-Token abrufbar. */}
      {studentCards.length > 0 && (
        <div className="card p-5">
          <h2 className="mb-1 text-base font-semibold text-primary">Studierendenausweis</h2>
          <p className="mb-3 text-sm text-muted">
            Vom Entleiher mit der Anfrage eingereicht. Nur intern sichtbar — über
            den öffentlichen Status-Link nicht abrufbar.
          </p>
          <ul className="space-y-1">
            {studentCards.map((d) => (
              <li key={d.id}>
                <a
                  href={`/api/inventory/attachment/${d.id}`}
                  target="_blank"
                  rel="noopener"
                  className="text-sm font-medium text-brand-600 hover:underline"
                >
                  Studierendenausweis ({d.filename})
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Hinweise für den Entleiher (über den Status-Link sichtbar) */}
      {canEdit ? <BorrowerNoteForm loanId={loan.id} initial={loan.borrowerNote ?? ""} /> : <section className="card p-5"><h2 className="text-base font-semibold text-primary">Hinweise für den Entleiher</h2><p className="mt-2 whitespace-pre-wrap text-sm text-secondary">{loan.borrowerNote || "—"}</p></section>}

      {/* Dokumente des Vorgangs (Leihvertrag/-antrag) */}
      <div className="card p-5">
        <h2 className="mb-1 text-base font-semibold text-primary">Dokumente</h2>
        <p className="mb-3 text-sm text-muted">
          Leihvertrag/-antrag für diesen Vorgang. Der bereitgestellte Vertrag
          erscheint auf der öffentlichen Statusseite zum Unterschreiben.
        </p>
        <LoanContractUpload
          canEdit={canEdit}
          loanId={loan.id}
          docs={docs}
          hasCert={!!user.certSubject}
        />
      </div>
    </div>
  );
}
