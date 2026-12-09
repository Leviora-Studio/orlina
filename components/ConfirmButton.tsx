// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useState, useTransition, type ReactNode } from "react";
import { Modal } from "@/components/Modal";
import { ConfirmError, ConfirmFooter, ConfirmInput, ConfirmLead, Kbd } from "@/components/ui/ConfirmParts";

/**
 * Button, der eine Aktion erst nach Bestätigung im In-App-Modal ausführt
 * (kein Browser-Dialog). `action` ist eine bereits gebundene Server-Action.
 */
export function ConfirmButton({
  action,
  label,
  className,
  title,
  message,
  confirmLabel = "Bestätigen",
  confirmClassName = "btn-primary",
  requireTyped,
}: {
  action: (confirmation?: string) => Promise<{ error?: string } | void>;
  label: ReactNode;
  className?: string;
  title: string;
  message?: string;
  confirmLabel?: string;
  confirmClassName?: string;
  /** Wenn gesetzt: dieses Wort muss eingetippt werden, um zu bestätigen. */
  requireTyped?: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [pending, startTransition] = useTransition();
  const unlocked = !requireTyped || typed.trim() === requireTyped;

  const close = () => {
    setOpen(false);
    setTyped("");
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setError(null);
          setTyped("");
          setOpen(true);
        }}
      >
        {label}
      </button>

      <Modal open={open} onClose={close} title={title}>
        {message && <ConfirmLead tone={confirmClassName.includes("danger") ? "danger" : "brand"}><p>{message}</p></ConfirmLead>}
        {requireTyped && (
          <div className="mt-5">
            <label className="label">
              Zum Bestätigen <Kbd>{requireTyped}</Kbd> eingeben:
            </label>
            <ConfirmInput
              matched={unlocked}
              className="w-full sm:w-64"
              placeholder={`${requireTyped} eingeben`}
              value={typed}
              disabled={pending}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        )}
        {error && <ConfirmError>{error}</ConfirmError>}
        <ConfirmFooter>
          <button type="button" onClick={close} className="btn-secondary">
            Abbrechen
          </button>
          <button
            type="button"
            disabled={pending || !unlocked}
            className={confirmClassName}
            onClick={() =>
              startTransition(async () => {
                const r = await action(requireTyped ? typed : undefined);
                if (r && "error" in r && r.error) {
                  setError(r.error);
                } else {
                  close();
                }
              })
            }
          >
            {confirmLabel}
          </button>
        </ConfirmFooter>
      </Modal>
    </>
  );
}
