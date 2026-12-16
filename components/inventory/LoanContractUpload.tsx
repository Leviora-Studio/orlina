// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Select } from "@/components/Select";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { SubmitButton } from "@/components/SubmitButton";
import { FileInput } from "@/components/FileInput";
import { UPLOAD_ROW } from "@/components/ui/action-row";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import type { ClientInventoryAttachment } from "@/lib/inventory-attachment-kinds";
import {
  deleteInventoryAttachmentConfirmedAction,
  uploadLoanContractAction,
  type AttachmentState,
} from "@/app/intern/inventar/item/[itemId]/attachment-actions";
import { saveInventoryPdfEditsAction } from "@/app/intern/inventar/item/[itemId]/pdf-actions";

const KIND_LABEL: Record<string, string> = {
  loan_contract: "Leihvertrag",
  loan_request: "Leihantrag",
};

export function LoanContractUpload({
  loanId,
  docs,
  hasCert = false,
  canEdit = true,
}: {
  canEdit?: boolean;
  loanId: number;
  docs: ClientInventoryAttachment[];
  hasCert?: boolean;
}) {
  const [state, action] = useActionState(
    uploadLoanContractAction,
    {} as AttachmentState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    if (state.ok) {
      formRef.current?.reset();
      setResetKey((k) => k + 1);
    }
  }, [state.ok]);

  return (
    <div className="mt-3 rounded-lg border border-subtle bg-sunken/40 p-3">
      <p className="mb-1.5 text-xs font-medium text-muted">
        Vertrag / Antrag zum Vorgang
      </p>
      {docs.length > 0 && (
        <ul className="mb-2 space-y-1">
          {docs.map((d) => (
            <li
              key={d.id}
              className="flex items-center justify-between gap-2 text-sm"
            >
              <AttachmentLink
                id={d.id}
                filename={d.filename}
                mime={d.mime}
                src={`/api/inventory/attachment/${d.id}`}
                editable={canEdit}
                hasCert={hasCert}
                fieldsUrl={`/api/inventory/attachment/${d.id}/fields`}
                saveAction={saveInventoryPdfEditsAction}
                label={`${KIND_LABEL[d.kind] ?? "Datei"}: ${d.filename}`}
                className="truncate text-brand-600 hover:underline"
              />
              <span className="flex shrink-0 items-center gap-2 text-xs text-muted">
                {d.uploadedBy == null ? "vom Entleiher" : "bereitgestellt"}
                {canEdit && <DeleteConfirm action={deleteInventoryAttachmentConfirmedAction.bind(null,d.id)} wordInModal recycleBin={false} compact buttonLabel="löschen" buttonClassName="text-slate-400 hover:text-red-600" title="Inventardatei endgültig löschen" message="Diese Datei wird endgültig entfernt. Diese Aktion kann nicht rückgängig gemacht werden."/>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && <form
        ref={formRef}
        action={action}
        className={UPLOAD_ROW}
      >
        <input type="hidden" name="loanId" value={loanId} />
        <Select
          name="kind"
          defaultValue="loan_contract"
          className="w-full sm:w-44"
          options={[
            { value: "loan_contract", label: "Leihvertrag" },
            { value: "loan_request", label: "Leihantrag" },
          ]}
        />
        <FileInput key={resetKey} name="file" accept=".pdf" required />
        <SubmitButton className="btn-secondary shrink-0">
          Hochladen
        </SubmitButton>
      </form>}
      {state.error && <p className="mt-1 text-xs text-danger-700">{state.error}</p>}
    </div>
  );
}
