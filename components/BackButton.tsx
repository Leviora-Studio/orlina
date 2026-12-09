// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Icon } from "./ui/Icon";

/**
 * Globaler In-App-Zurück-Button: geht einen Schritt zurück (wie der
 * Browser-Zurück-Knopf). Fällt auf die Startseite zurück, wenn es keine
 * In-App-Historie gibt (z.B. nach Direkteinstieg per Link).
 *
 * Ohne `label`: kompakter Icon-Button (für die globale Leiste).
 * Mit `label`: Text-Variante (z.B. in der Kartenansicht neben dem Board-Link).
 */
export function BackButton({
  label,
  className,
}: {
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const go = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/intern");
    }
  };

  if (label) {
    return (
      <button
        type="button"
        onClick={go}
        className={
          className ??
          "inline-flex items-center gap-1.5 text-small font-medium text-secondary hover:text-primary"
        }
      >
        <Icon icon={ArrowLeft} size={14} /> {label}
      </button>
    );
  }

  return (
    <button
      type="button"
      aria-label="Zurück"
      title="Zurück"
      onClick={go}
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-strong bg-surface text-secondary shadow-xs transition-colors duration-fast hover:bg-surface-hover hover:text-primary"
    >
      <Icon icon={ArrowLeft} />
    </button>
  );
}
