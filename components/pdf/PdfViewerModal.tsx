// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { Download } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { PdfEditorProps } from "./PdfEditor";

const PdfEditor = dynamic(() => import("./PdfEditor"), {
  ssr: false,
  loading: () => (
    <p className="p-6 text-sm text-slate-500">Viewer wird geladen…</p>
  ),
});

export type PdfViewerModalProps = {
  open: boolean;
  onClose: () => void;
  src: string;
  filename: string;
  mime: string;
  attachmentId: number;
  editable: boolean;
  signOnly?: boolean;
  hasCert: boolean;
  fieldsUrl?: string;
  saveAction?: PdfEditorProps["saveAction"];
  sourceVersion?: string;
  saveButtonLabel?: string;
  saveButtonTitle?: string;
  /** Optional: nur dieses vordefinierte Signaturfeld (z. B. "speaker"/"finance") zum Anklicken anbieten. */
  activeSignatureSlotId?: string;
};

export function PdfViewerModal({
  open,
  onClose,
  src,
  filename,
  mime,
  attachmentId,
  editable,
  signOnly = false,
  hasCert,
  fieldsUrl,
  saveAction,
  sourceVersion,
  saveButtonLabel,
  saveButtonTitle,
  activeSignatureSlotId,
}: PdfViewerModalProps) {
  // Ungespeicherte Editor-Änderungen nicht per Esc/Klick daneben verwerfen.
  const dirtyRef = useRef(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const onDirtyChange = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const requestClose = useCallback(() => {
    if (dirtyRef.current) setConfirmClose(true);
    else onClose();
  }, [onClose]);
  const discardAndClose = () => {
    dirtyRef.current = false;
    setConfirmClose(false);
    onClose();
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirmClose) requestClose();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, requestClose, confirmClose]);

  // Beim erneuten Öffnen ohne alte Markierung starten.
  useEffect(() => {
    if (!open) {
      dirtyRef.current = false;
      setConfirmClose(false);
    }
  }, [open]);

  if (!open) return null;

  const isPdf = mime === "application/pdf";
  const isImage = mime.startsWith("image/");

  return (
    <div
      className="fixed inset-0 z-modal flex animate-fade-in items-center justify-center bg-overlay p-0 sm:p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div className="flex h-full w-full max-w-[90rem] animate-dialog-in flex-col overflow-hidden bg-surface shadow-xl sm:h-[calc(100vh-3rem)] sm:rounded-2xl">
        {isPdf ? (
          <PdfEditor
            src={src}
            filename={filename}
            attachmentId={attachmentId}
            signOnly={signOnly}
            editable={editable}
            hasCert={hasCert}
            onClose={requestClose}
            onDirtyChange={onDirtyChange}
            fieldsUrl={fieldsUrl}
            saveAction={saveAction}
            sourceVersion={sourceVersion}
            saveButtonLabel={saveButtonLabel}
            saveButtonTitle={saveButtonTitle}
            activeSignatureSlotId={activeSignatureSlotId}
          />
        ) : (
          <>
            <div className="flex min-h-14 items-center justify-between gap-3 border-b border-subtle bg-surface px-4 py-2.5">
              <span className="max-w-[70%] truncate text-sm font-medium text-primary" title={filename}>
                {filename}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={src}
                  target="_blank"
                  rel="noopener"
                  className="btn-secondary btn-sm"
                >
                  <Icon icon={Download} />
                  Herunterladen
                </a>
                <button type="button" className="btn-secondary btn-sm" onClick={onClose}>
                  Schließen
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto bg-neutral-800 p-4 sm:p-6">
              {isImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={src} alt={filename} className="max-w-full rounded-sm bg-surface shadow-lg" />
              ) : (
                <p className="rounded-lg bg-surface p-6 text-sm text-secondary">
                  Vorschau nicht möglich.{" "}
                  <a href={src} target="_blank" rel="noopener" className="text-brand-600 underline">
                    Datei öffnen
                  </a>
                </p>
              )}
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmClose}
        title="Änderungen verwerfen?"
        message="Im PDF gibt es ungespeicherte Änderungen. Beim Schließen gehen sie verloren."
        confirmLabel="Verwerfen"
        onClose={() => setConfirmClose(false)}
        onConfirm={discardAndClose}
      />
    </div>
  );
}
