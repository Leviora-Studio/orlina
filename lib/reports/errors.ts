// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Fehlermeldung für Export-/Reportrouten und Server Actions. Fachliche Hinweise (eigene `Error`s ohne
 * Ursache) gehen an den Browser; Datenbank-, Datei- und Laufzeitfehler nicht, weil
 * deren Texte Query-Text samt Parametern oder Speicherpfade enthalten können.
 */
export function reportErrorMessage(error: unknown, fallback: string, label: string): string {
  const technical = !(error instanceof Error) || "cause" in error || "code" in error || /Failed query|ENOENT|EACCES/.test(error.message);
  if (technical) {
    console.error(`[${label}]`, error instanceof Error ? error.name : "Error");
    return fallback;
  }
  return error.message;
}
