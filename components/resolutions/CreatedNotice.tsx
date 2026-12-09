// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useEffect } from "react";

/** Einmaliger Hinweis nach dem Anlegen; entfernt `?neu=1` aus der Adresse, damit er nicht stehen bleibt. */
export function CreatedNotice({ number }: { number: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("neu");
    window.history.replaceState(window.history.state, "", url);
  }, []);
  return <p role="status" className="mb-5 rounded-lg border border-success-200 bg-success-50 px-4 py-3 text-sm text-success-800">Beschluss angelegt. Er hat die Nummer <span className="font-semibold tabular-nums">{number}</span> erhalten.</p>;
}
