// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useTransition } from "react";
import { toast } from "@/components/ui/Toaster";
import type { RoadmapState } from "@/app/intern/vorhaben/actions";

/** Führt eine Server Action aus; Fehler erscheinen am angegebenen Ort oder als Hinweis. */
export function useRoadmapAction() {
  const [pending, start] = useTransition();
  const run = (action: () => Promise<RoadmapState | void>, options: { onSuccess?: () => void; onError?: (message: string) => void; rollback?: () => void } = {}) => start(async () => {
    const fail = (message: string) => { (options.onError ?? ((text: string) => toast(text, "error")))(message); options.rollback?.(); };
    try {
      const result = await action();
      if (result?.error) fail(result.error); else options.onSuccess?.();
    } catch (error) {
      // Weiterleitungen von Next.js laufen als Ausnahme durch und dürfen nicht abgefangen werden.
      if (typeof (error as { digest?: unknown })?.digest === "string" && (error as { digest: string }).digest.startsWith("NEXT_")) throw error;
      fail("Das hat nicht geklappt. Bitte Verbindung prüfen und erneut versuchen.");
    }
  });
  return { pending, run };
}
