// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { ArrowRight } from "lucide-react";
import { useActionState } from "react";
import Link from "next/link";
import { ConfirmButton } from "@/components/ConfirmButton";
import {
  activateLoanTrackingAction,
  deactivateLoanTrackingAction,
  type LoanBoardState,
} from "@/app/intern/inventar/[id]/einstellungen/actions";

/**
 * Aufgabentracking aktivieren/deaktivieren. Bei Aktivierung wird ein dediziertes
 * Leihvorgang-Board (System-Board) angelegt — kein Auswählen bestehender Boards.
 */
export function LoanBoardEditor({
  boardId,
  loanBoard,
  suggestedName,
}: {
  boardId: number;
  loanBoard: { id: number; name: string } | null;
  suggestedName: string;
}) {
  const [state, action, pending] = useActionState(
    activateLoanTrackingAction.bind(null, boardId),
    {} as LoanBoardState,
  );

  if (loanBoard) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-slate-500">
          Aufgabentracking ist aktiv. Jeder Entleihvorgang wird zu einer Karte
          auf diesem Board; der Antragsteller sieht dessen Spalten als Status.
          Ein Klick auf eine Karte öffnet die Leih-Detailansicht (Vertrag,
          Hinweise …).
        </p>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-success-200 bg-success-50/50 px-4 py-3">
          <span className="text-sm">
            <span className="font-medium text-slate-800">{loanBoard.name}</span>
            <span className="ml-2 inline-flex h-6 items-center rounded-md bg-success-50 px-2 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200/80">
              aktiv
            </span>
          </span>
          <Link
            href={`/intern/board/${loanBoard.id}`}
            className="btn-secondary ml-auto"
          >
            Board öffnen <Icon icon={ArrowRight} />
          </Link>
          <ConfirmButton
            action={deactivateLoanTrackingAction.bind(null, boardId)}
            className="btn-danger-outline"
            label="Entfernen"
            title="Leihvorgang-Board entfernen?"
            message="Das Tracking-Board mit seinen Karten, Kommentaren und Anhängen wird für 30 Tage in den Papierkorb verschoben. Admins können es wiederherstellen. Laufende und abgeschlossene Leihvorgänge sowie ihre Inventar-Dokumente bleiben erhalten; die Tracking-Verknüpfung wird vorübergehend entfernt."
            confirmLabel="Entfernen"
            confirmClassName="btn-danger"
            requireTyped="LÖSCHEN"
          />
        </div>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-3">
      <p className="text-sm text-slate-500">
        Aktiviere das Aufgabentracking: Es wird automatisch ein eigenes
        Kanban-Board für die Leihvorgänge angelegt. Zugriff/Freigaben
        entsprechen dem Inventar; die Vorgangs-Karten öffnen die
        Leih-Detailansicht.
      </p>
      <div>
        <label htmlFor="lb-name" className="label">
          Name des Leihvorgang-Boards
        </label>
        <input
          id="lb-name"
          name="boardName"
          className="input sm:w-96"
          defaultValue={suggestedName}
        />
      </div>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="btn-primary">
          Aufgabentracking aktivieren
        </button>
        {state.error && (
          <span className="text-sm text-red-600">{state.error}</span>
        )}
        {state.success && (
          <span className="text-sm text-green-600">{state.success}</span>
        )}
      </div>
    </form>
  );
}
