// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { Icon } from "./ui/Icon";

export function Modal({
  open,
  onClose,
  title,
  children,
  headerActions,
  showCloseButton = true,
  portal = false,
  manageFocus = false,
  keepMounted = false,
  maxWidth = "max-w-2xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  headerActions?: React.ReactNode;
  /**
   * X-Button in der Kopfzeile. Default `true` — nur Modals, die bewusst eigene
   * Abschluss-Buttons anbieten (z. B. „Neue Karte" mit Verwerfen/Fertig),
   * schalten ihn ab. Escape und Backdrop rufen weiterhin `onClose` auf.
   */
  showCloseButton?: boolean;
  portal?: boolean;
  manageFocus?: boolean;
  keepMounted?: boolean;
  maxWidth?: "max-w-2xl" | "max-w-4xl" | "max-w-6xl";
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const frame = manageFocus ? requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('button, input, textarea, [tabindex="0"]')?.focus()) : null;
    const onKey = (e: KeyboardEvent) => {
      const modals = document.querySelectorAll('[aria-modal="true"]');
      if (modals.item(modals.length - 1) !== panel.current) return;
      // Ein offenes Auswahlmenü oder Kalender im Dialog schließt zuerst nur sich selbst.
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[data-app-popover]") && !panel.current?.querySelector('[role="listbox"], [role="dialog"][aria-label$="Kalender"]')) close.current();
      if (manageFocus && e.key === "Tab" && !((e.target as Element)?.closest('[data-app-popover]'))) {
        const elements = [...(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled):not([type="hidden"]), textarea:not(:disabled), [tabindex="0"]') ?? [])].filter(node => node.getClientRects().length);
        const first = elements[0], last = elements.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (frame !== null) cancelAnimationFrame(frame);
      if (manageFocus && previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, manageFocus]);

  if (!open && !keepMounted) return null;
  if (portal && typeof document === "undefined") return null;

  // DESIGN.md §6.7: overlay, rounded dialog with soft entrance; below `sm`
  // the dialog becomes a bottom sheet.
  const content = (
    <div
      style={!open ? { display: "none" } : undefined}
      className="fixed inset-0 z-modal flex items-end justify-center overflow-y-auto bg-overlay animate-fade-in backdrop-blur-[2px] sm:items-start sm:p-8"
      onClick={onClose}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal={open ? "true" : undefined}
        aria-labelledby={titleId}
        className={`w-full ${maxWidth} max-h-[92vh] animate-sheet-in overflow-hidden rounded-t-2xl border border-subtle bg-surface shadow-xl sm:max-h-none sm:animate-dialog-in sm:rounded-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-neutral-300" />
        </div>
        <div className="flex items-start justify-between gap-3 border-b border-subtle bg-surface-hover/80 px-6 pb-3.5 pt-4 sm:pt-5">
          <h2 id={titleId} className="min-w-0 break-words pt-0.5 text-base font-semibold text-primary">{title}</h2>
          <div className="flex shrink-0 items-center gap-2">
            {headerActions}
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Schließen"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors duration-fast hover:bg-neutral-100 hover:text-primary focus-visible:shadow-focus focus-visible:outline-none"
              >
                <Icon icon={X} size={18} />
              </button>
            )}
          </div>
        </div>
        <div className="max-h-[calc(92vh-5rem)] overflow-y-auto px-6 pb-6 pt-5 sm:max-h-[calc(100vh-10rem)]">{children}</div>
      </div>
    </div>
  );
  return portal ? createPortal(content, document.body) : content;
}
