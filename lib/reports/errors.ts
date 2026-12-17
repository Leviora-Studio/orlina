// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Fehlermeldung für Export-/Reportrouten und Server Actions. Fachliche Hinweise (eigene `Error`s ohne
 * Ursache) gehen an den Browser; Datenbank-, Datei- und Laufzeitfehler nicht, weil
 * deren Texte Query-Text samt Parametern oder Speicherpfade enthalten können.
 */
/** Eingebaute Laufzeitfehler (JSON.parse, Programmierfehler) sind nie fachliche Hinweise. */
const RUNTIME_ERRORS = [SyntaxError, TypeError, RangeError, ReferenceError, EvalError, URIError];
/** Bibliotheksfehler (Playwright, pdf-lib, node-forge …) tragen eigene Klassennamen. */
const LIBRARY_ERROR_NAMES = /^(?:TimeoutError|AbortError|TargetClosedError|EncryptedPDFError|InvalidPDFDateStringError|UnexpectedObjectTypeError|PDFParsingError|MissingPDFHeaderError|NumberParsingError|StalledParserError|UnbalancedParenthesisError|DOMException)$/;
const LIBRARY_MESSAGES = /Failed query|ENOENT|EACCES|EPERM|EMFILE|ECONN|browserType\.|page\.|net::|Target (?:page, context or browser )?(?:has been )?closed|Protocol error|\/app\/|\/tmp\//;

export function reportErrorMessage(error: unknown, fallback: string, label: string): string {
  const technical = !(error instanceof Error) || "cause" in error || "code" in error
    || RUNTIME_ERRORS.some((type) => error instanceof type)
    || LIBRARY_ERROR_NAMES.test(error.name) || LIBRARY_ERROR_NAMES.test(error.constructor?.name ?? "")
    || LIBRARY_MESSAGES.test(error.message);
  if (technical) {
    console.error(`[${label}]`, error instanceof Error ? error.name : "Error");
    return fallback;
  }
  return error.message;
}
