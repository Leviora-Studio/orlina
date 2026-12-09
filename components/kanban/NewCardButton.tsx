// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Plus } from "lucide-react";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { Modal } from "@/components/Modal";
import { CardEditor } from "@/components/antrag/CardEditor";
import {
  AttachmentSlot,
  WeitereAttachments,
} from "@/components/antrag/Attachments";
import {
  createBlankCardAction,
  finalizeNewCardAction,
} from "@/app/intern/board/actions";
import { discardCardAction } from "@/app/intern/card/[id]/actions";
import type { PriorityOption } from "@/lib/priorities";
import type { AccountOption } from "@/lib/accounts";

export function NewCardButton({
  boardId,
  visible,
  priorities,
  accounts,
  defaultAccountId,
  currentUser,
}: {
  boardId: number;
  visible: string[];
  priorities: PriorityOption[];
  accounts: AccountOption[];
  defaultAccountId: number | null;
  currentUser: {
    id: number;
    username: string;
    name: string | null;
    avatarPath: string | null;
  };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [cardId, setCardId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  // Verhindert ein Rennen zwischen Verwerfen und Behalten (z.B. Escape/Backdrop
  // während des Verwerfen-Awaits): Sobald einer der beiden Wege startet, ist der
  // andere gesperrt – sonst könnte eine gerade verworfene Karte über onClose
  // doch noch finalisiert werden und eine Antragsnummer verbrauchen.
  const closing = useRef(false);

  async function start() {
    setUnsaved(false);
    setBusy(true);
    const res = await createBlankCardAction(boardId);
    setBusy(false);
    if (res.id) {
      closing.current = false;
      setCardId(res.id);
      setOpen(true);
    }
  }

  // Behalten (Fertig/Schließen): hier wird – falls aktiv – die Antragsnummer
  // vergeben. Verwerfen läuft NICHT hier durch → verbraucht keine Nummer.
  async function keep() {
    if (closing.current || unsaved) return;
    closing.current = true;
    const id = cardId;
    setOpen(false);
    setCardId(null);
    if (id) await finalizeNewCardAction(id);
    router.refresh();
  }

  async function discard(confirmation?:string) {
    if(closing.current||cardId==null)return;
    closing.current=true;
    try{const result=await discardCardAction(cardId,confirmation);if(result?.error)return result;setOpen(false);setCardId(null);router.refresh();}
    finally{closing.current=false;}
  }

  const has = (k: string) => visible.includes(k);

  return (
    <>
      <button
        onClick={start}
        disabled={busy}
        className="btn-primary"
      >
        <Plus size={16} strokeWidth={1.75} aria-hidden />
        {"Neue Karte"}
      </button>

      {/* Kein X-Button: Die Karte existiert bereits (Auto-Speichern), deshalb
          gibt es hier nur die eindeutigen Wege „Verwerfen" (löscht) und
          „Fertig" (behält). Escape und Backdrop laufen über onClose → keep,
          also denselben Behalten-Pfad wie „Fertig". */}
      <Modal
        open={open && cardId !== null}
        onClose={keep}
        showCloseButton={false}
        title="Neue Karte"
        headerActions={
          <>
            <DeleteConfirm action={discard} recycleBinMessage="Die bereits gespeicherte neue Karte wird mit ihren Inhalten und Anhängen für 30 Tage in den Board-Papierkorb verschoben. Schreibberechtigte können sie dort wiederherstellen oder endgültig löschen." wordInModal buttonLabel="Verwerfen" buttonClassName="btn-danger btn-sm" title="Neue Karte verwerfen"/>
            <button onClick={keep} disabled={unsaved} title={unsaved ? "Bitte zuerst alle Felder gültig ausfüllen und das automatische Speichern abwarten." : undefined} className="btn-primary btn-sm">
              Fertig
            </button>
          </>
        }
      >
        {cardId !== null && (
          <div className="space-y-6">
            <CardEditor
              onDirtyChange={setUnsaved}
              cardId={cardId}
              boardId={boardId}
              visible={visible}
              initial={{
                title: "",
                applicant: "",
                submitterEmail: null,
                budgetTitle: null,
                number: null,
                deadline: null,
                meeting: null,
                decisionRef: null,
                instructionDate: null,
                transferDate: null,
                requestedAmount: null,
                approvedAmount: null,
                actualAmount: null,
                priorityId: null,
                accountId: defaultAccountId,
                notes: null,
                applicantNote: null,
              }}
              creator={currentUser}
              assignees={[]}
              priorities={priorities}
              accounts={accounts}
            />

            {(has("finance_request") ||
              has("student_card") ||
              has("annex_a") ||
              has("annex_b") ||
              has("other_pdfs")) && (
              <div className="space-y-4 border-t border-subtle pt-4">
                <h3 className="text-sm font-semibold text-primary">Anhänge</h3>
                {has("finance_request") && (
                  <AttachmentSlot
                    cardId={cardId}
                    kind="finance_request"
                    label="Finanzantrag (PDF)"
                    accept="application/pdf,.pdf"
                    current={null}
                  />
                )}
                {has("student_card") && (
                  <AttachmentSlot
                    cardId={cardId}
                    kind="student_card"
                    label="Studierendenausweis (PDF/PNG/JPG)"
                    accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
                    current={null}
                  />
                )}
                {has("annex_a") && (
                  <AttachmentSlot
                    cardId={cardId}
                    kind="annex_a"
                    label="Anlage A (PDF)"
                    accept="application/pdf,.pdf"
                    current={null}
                  />
                )}
                {has("annex_b") && (
                  <AttachmentSlot
                    cardId={cardId}
                    kind="annex_b"
                    label="Anlage B (PDF)"
                    accept="application/pdf,.pdf"
                    current={null}
                  />
                )}
                {has("other_pdfs") && (
                  <WeitereAttachments cardId={cardId} items={[]} />
                )}
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
