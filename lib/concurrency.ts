// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Nicht wartende Plätze für speicher- oder rechenintensive Arbeit (ZIP-Downloads,
 * Dateiprüfungen, große MCP-Anfragen): global und optional je Schlüssel (Person,
 * Freigabe) begrenzt. Ist kein Platz frei, liefert `tryAcquire` `null`; der Aufrufer
 * antwortet sofort (z. B. 503 mit Retry-After) statt Anfragen im Speicher zu stauen.
 * In-Process wie das Rate-Limit (ein Container = eine Instanz).
 */
export function createSlotLimiter(limits: { global: number; perKey?: number }) {
  let active = 0;
  const byKey = new Map<string, number>();
  return {
    tryAcquire(key?: string): (() => void) | null {
      if (active >= limits.global) return null;
      if (key != null && limits.perKey != null && (byKey.get(key) ?? 0) >= limits.perKey) return null;
      active++;
      if (key != null) byKey.set(key, (byKey.get(key) ?? 0) + 1);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
        if (key == null) return;
        const next = (byKey.get(key) ?? 1) - 1;
        if (next <= 0) byKey.delete(key);
        else byKey.set(key, next);
      };
    },
  };
}
