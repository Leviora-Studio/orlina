// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { Modal } from "./Modal";
import { ConfirmFooter, ConfirmLead } from "./ui/ConfirmParts";

export function ConfirmDialog({ open, title, message, onConfirm, onClose, confirmLabel = "Verwerfen", disabled = false, error }: { open: boolean; title: string; message: string; onConfirm: () => void; onClose: () => void; confirmLabel?: string; disabled?: boolean; error?: string }) {
  return <Modal portal manageFocus open={open} title={title} onClose={onClose}>
    <ConfirmLead><p>{message}</p></ConfirmLead>
    {error && <p role="alert" className="mt-4 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm text-red-700">{error}</p>}
    <ConfirmFooter><button type="button" className="btn-secondary" onClick={onClose}>Abbrechen</button><button type="button" className="btn-danger" disabled={disabled} onClick={onConfirm}>{confirmLabel}</button></ConfirmFooter>
  </Modal>;
}
