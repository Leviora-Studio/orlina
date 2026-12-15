// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Einheitliche Signaturfelder in von Orlina erzeugten Formularen
 * (Anweisungsanordnung, Antragsbescheid). Die normierten Koordinaten
 * (0..1 von oben links) werden im PDF-Info-Wörterbuch unter
 * `OrlinaSignatureSlots` gespeichert und vom PDF-Editor beim Öffnen gelesen.
 * Reine Browser-/Server-Funktionen ohne pdf-lib-Abhängigkeit.
 */

export const ORLINA_SIGNATURE_SLOTS_KEY = "OrlinaSignatureSlots";

export type SignatureSlot = {
  id: string;
  label: string;
  page: number;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
};

export type NormalizedRect = {
  page: number;
  xRatio: number;
  yRatio: number;
  wRatio: number;
  hRatio: number;
};

const MAX_SLOTS = 20;

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** Rundet Koordinaten deterministisch und begrenzt sie auf [0..1]. */
export function normalizeSignatureSlot(slot: SignatureSlot): SignatureSlot {
  const xRatio = Math.max(0, Math.min(1, round4(slot.xRatio)));
  const yRatio = Math.max(0, Math.min(1, round4(slot.yRatio)));
  const wRatio = Math.max(0.01, Math.min(1 - xRatio, round4(slot.wRatio)));
  const hRatio = Math.max(0.01, Math.min(1 - yRatio, round4(slot.hRatio)));
  return {
    id: slot.id.slice(0, 64),
    label: slot.label.slice(0, 120),
    page: Math.max(0, Math.floor(slot.page)),
    xRatio,
    yRatio,
    wRatio,
    hRatio,
  };
}

/** Parst das PDF-Info-Feld `OrlinaSignatureSlots` defensiv; ungültige Daten ergeben []. */
export function parseSignatureSlots(raw: unknown): SignatureSlot[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const result: SignatureSlot[] = [];
  for (const item of parsed.slice(0, MAX_SLOTS)) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const { id, label, page, xRatio, yRatio, wRatio, hRatio } = candidate;
    if (
      typeof id !== "string" ||
      !id.trim() ||
      typeof label !== "string" ||
      typeof page !== "number" ||
      !Number.isInteger(page) ||
      page < 0 ||
      typeof xRatio !== "number" ||
      typeof yRatio !== "number" ||
      typeof wRatio !== "number" ||
      typeof hRatio !== "number" ||
      ![xRatio, yRatio, wRatio, hRatio].every(Number.isFinite) ||
      xRatio < 0 ||
      yRatio < 0 ||
      wRatio <= 0 ||
      hRatio <= 0 ||
      xRatio > 1 ||
      yRatio > 1
    ) {
      continue;
    }
    result.push(normalizeSignatureSlot({ id: id.trim(), label, page, xRatio, yRatio, wRatio, hRatio }));
  }
  return result;
}

/**
 * Prüft, ob eine vorhandene Signatur-Annotation auf derselben Seite den
 * vorgesehenen Signaturbereich bereits belegt (mind. 25 % Flächenüberschneidung).
 */
export function isSignatureSlotOccupied(
  slot: SignatureSlot,
  existingSignatures: readonly NormalizedRect[],
): boolean {
  const slotArea = slot.wRatio * slot.hRatio;
  if (slotArea <= 0) return false;
  for (const sig of existingSignatures) {
    if (sig.page !== slot.page) continue;
    const xOverlap = Math.max(
      0,
      Math.min(slot.xRatio + slot.wRatio, sig.xRatio + sig.wRatio) -
        Math.max(slot.xRatio, sig.xRatio),
    );
    const yOverlap = Math.max(
      0,
      Math.min(slot.yRatio + slot.hRatio, sig.yRatio + sig.hRatio) -
        Math.max(slot.yRatio, sig.yRatio),
    );
    if (xOverlap * yOverlap >= slotArea * 0.25) return true;
  }
  return false;
}
