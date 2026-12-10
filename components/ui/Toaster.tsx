// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useState } from "react";
import { Check, CircleAlert, Info, X } from "lucide-react";
import { Icon } from "./Icon";

type ToastTone = "success" | "error" | "info";
type ToastItem = { id: number; message: string; tone: ToastTone };
const EVENT = "orlina:toast";

/**
 * Kurze Bestätigungen nach expliziten Aktionen ohne sichtbare Änderung vor
 * Ort (DESIGN.md §7.3). Ergänzt Inline-Meldungen, ersetzt sie nicht.
 */
export function toast(message: string, tone: ToastTone = "success") {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<{ message: string; tone: ToastTone }>(EVENT, { detail: { message, tone } }));
}

let nextId = 0;

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  useEffect(() => {
    const onToast = (event: Event) => {
      const { message, tone } = (event as CustomEvent<{ message: string; tone: ToastTone }>).detail;
      const id = nextId++;
      setItems((current) => [...current.slice(-2), { id, message, tone }]);
      if (tone !== "error") setTimeout(() => setItems((current) => current.filter((item) => item.id !== id)), 4000);
    };
    window.addEventListener(EVENT, onToast);
    return () => window.removeEventListener(EVENT, onToast);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 top-4 z-toast flex flex-col items-center gap-2 md:inset-x-auto md:bottom-6 md:right-6 md:top-auto md:items-end">
      {items.map((item) => (
        <div key={item.id} className="pointer-events-auto flex w-full max-w-sm animate-rise-in items-start gap-3 rounded-xl border border-white/10 bg-chrome-bg px-4 py-3 text-sm text-white shadow-xl">
          <Icon
            icon={item.tone === "error" ? CircleAlert : item.tone === "info" ? Info : Check}
            className={item.tone === "error" ? "mt-0.5 text-danger-300" : item.tone === "info" ? "mt-0.5 text-[#7DB4FF]" : "mt-0.5 text-success-300"}
          />
          <span className="min-w-0 flex-1">{item.message}</span>
          <button type="button" onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))} aria-label="Hinweis schließen" className="-mr-1 inline-flex h-6 w-6 items-center justify-center rounded-md text-[#8EA2C4] hover:bg-white/10 hover:text-white">
            <Icon icon={X} size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
