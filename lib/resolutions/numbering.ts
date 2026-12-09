// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Beschlussnummern je Unterregister: Präfix · fortlaufende Zahl · Kürzel, verbunden mit
// dem Trennzeichen; leere Teile entfallen. Client-sicher (keine DB), damit Admin-Formular
// und Server dieselbe Vorschau bzw. Vergabe verwenden.

export type ResolutionNumbering = {
  prefix: string;
  separator: string;
  padding: number;
  code: string;
  next: number;
};

export const NUMBERING_LIMITS = { prefix: 30, separator: 3, code: 20, padding: 12, next: 999_999_999 } as const;

export function formatResolutionNumber(config: Omit<ResolutionNumbering, "next">, counter: number): string {
  const digits = config.padding > 0 ? String(counter).padStart(config.padding, "0") : String(counter);
  return [config.prefix.trim(), digits, config.code.trim()].filter((part) => part !== "").join(config.separator);
}

/** Prüft die Eingaben des Admin-Formulars; liefert die bereinigte Konfiguration oder eine Meldung. */
export function parseNumbering(input: { prefix: unknown; separator: unknown; padding: unknown; code: unknown; next: unknown }):
  | { ok: true; value: ResolutionNumbering }
  | { ok: false; error: string } {
  const text = (value: unknown) => (typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, "") : "");
  const prefix = text(input.prefix).trim();
  const separator = text(input.separator);
  const code = text(input.code).trim();
  const padding = Number(text(input.padding).trim() || "0");
  const next = Number(text(input.next).trim() || "1");
  if (prefix.length > NUMBERING_LIMITS.prefix) return { ok: false, error: `Das Präfix darf höchstens ${NUMBERING_LIMITS.prefix} Zeichen haben.` };
  if (separator.length > NUMBERING_LIMITS.separator) return { ok: false, error: `Das Trennzeichen darf höchstens ${NUMBERING_LIMITS.separator} Zeichen haben.` };
  if (/\s/.test(separator) && separator.trim() !== "") return { ok: false, error: "Das Trennzeichen darf keine Leerzeichen enthalten." };
  if (code.length > NUMBERING_LIMITS.code) return { ok: false, error: `Das Kürzel darf höchstens ${NUMBERING_LIMITS.code} Zeichen haben.` };
  if (!Number.isInteger(padding) || padding < 0 || padding > NUMBERING_LIMITS.padding) return { ok: false, error: `Die Stellenzahl muss zwischen 0 und ${NUMBERING_LIMITS.padding} liegen.` };
  if (!Number.isInteger(next) || next < 1 || next > NUMBERING_LIMITS.next) return { ok: false, error: "Die nächste Nummer muss eine ganze Zahl ab 1 sein." };
  return { ok: true, value: { prefix, separator, padding, code, next } };
}
