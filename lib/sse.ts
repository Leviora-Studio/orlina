// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import {subscribeAppChanges} from "@/lib/app-realtime";
import {
  subscribeCardChanges,
  subscribeInventoryChanges,
  type CardChange,
  type InventoryChange,
} from "@/lib/realtime";

/**
 * Getrennte Budgets gleichzeitiger SSE-Streams je App-Instanz.
 *
 * Öffentliche Streams (Statusseiten, öffentliche Inventare) brauchen keine
 * Anmeldung. Teilten sie sich EINEN Zähler mit den angemeldeten Streams, könnte
 * ein anonymer Client mit einem einzigen gültigen Status-Token alle Plätze
 * belegen und damit auch die interne Live-Aktualisierung lahmlegen. Deshalb
 * zwei Budgets plus Kontingente je Schlüssel (Nutzer, IP-HMAC, Token-Hash).
 */
export type SseBudget = "public" | "authenticated";
export type SseQuota = {
  budget: SseBudget;
  /** Zusätzliche Kontingente je Schlüssel (z. B. `user:42`, `ip:‹hmac›`). */
  keys: { key: string; limit: number }[];
};
const MAX_SSE_CONNECTIONS: Record<SseBudget, number> = {
  authenticated: 500,
  public: 250,
};
const activeByBudget: Record<SseBudget, number> = { authenticated: 0, public: 0 };
const activeByKey = new Map<string, number>();

/** Kontingente je Schlüssel; die Werte sind bewusst großzügig (NAT, mehrere Tabs). */
export const SSE_LIMITS = {
  perUser: 20,
  perIp: 50,
  perToken: 10,
} as const;

/** Platz belegen oder die passende Ablehnung liefern (alles oder nichts). */
function acquire(quota: SseQuota): Response | null {
  if (activeByBudget[quota.budget] >= MAX_SSE_CONNECTIONS[quota.budget]) {
    return new Response("Zu viele gleichzeitige Live-Verbindungen.", {
      status: 503,
      headers: { "Retry-After": "30" },
    });
  }
  for (const { key, limit } of quota.keys) {
    if ((activeByKey.get(key) ?? 0) >= limit) {
      return new Response("Zu viele gleichzeitige Live-Verbindungen.", {
        status: 429,
        headers: { "Retry-After": "30" },
      });
    }
  }
  activeByBudget[quota.budget]++;
  for (const { key } of quota.keys) activeByKey.set(key, (activeByKey.get(key) ?? 0) + 1);
  return null;
}

function releaseQuota(quota: SseQuota): void {
  activeByBudget[quota.budget]--;
  for (const { key } of quota.keys) {
    const next = (activeByKey.get(key) ?? 1) - 1;
    if (next <= 0) activeByKey.delete(key);
    else activeByKey.set(key, next);
  }
}

/**
 * Baut eine Server-Sent-Events-Response, die bei jeder passenden Karten-
 * Änderung ein `data: change` sendet. `match` filtert die Notifications
 * (z. B. auf eine Board-ID oder ein Token). Heartbeats halten die Verbindung
 * durch Proxies offen; `X-Accel-Buffering: no` deaktiviert nginx-Pufferung.
 * `authorize` wird bei jeder Nachricht und jedem Heartbeat erneut geprüft;
 * eine Ablehnung oder ein Fehler schließt den Stream.
 */
function changeSSE<T>(
  signal: AbortSignal,
  subscribe: (cb: (c: T) => void) => () => void,
  match: (c: T) => boolean,
  authorize: (() => Promise<boolean>) | undefined,
  quota: SseQuota,
): Response {
  const rejected = acquire(quota);
  if (rejected) return rejected;

  const encoder = new TextEncoder();
  let released = false;
  let unsub: () => void = () => {};
  let heartbeat: ReturnType<typeof setInterval> | null = null;

  // Genau einmal aufräumen (Counter, Heartbeat, Subscription).
  const release = () => {
    if (released) return;
    released = true;
    releaseQuota(quota);
    if (heartbeat) clearInterval(heartbeat);
    unsub();
  };

  const stream = new ReadableStream({
    start(controller) {
      const send = (s: string) => {
        if (released) return;
        try {
          controller.enqueue(encoder.encode(s));
        } catch {
          release();
        }
      };
      const close = () => {
        release();
        try {
          controller.close();
        } catch {
          /* bereits geschlossen */
        }
      };

      send("retry: 5000\n\n");
      send(": connected\n\n");
      const checkedSend = async (value: string) => {
        try {
          if (authorize && !await authorize()) { close(); return; }
          send(value);
        } catch { close(); }
      };
      unsub = subscribe((c) => {
        if (match(c)) void checkedSend("data: change\n\n");
      });
      heartbeat = setInterval(() => void checkedSend(": ping\n\n"), 25000);
      signal.addEventListener("abort", close, {once:true});
      if(signal.aborted)close();
    },
    cancel() {
      release();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "private, no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

/** SSE der Karten-Änderungen, gefiltert über `match` (Board-/Karten- bzw. Vorgangs-ID). */
export function cardChangeSSE(
  signal: AbortSignal,
  match: (c: CardChange) => boolean,
  authorize: (() => Promise<boolean>) | undefined,
  quota: SseQuota,
): Response {
  return changeSSE(signal, subscribeCardChanges, match, authorize, quota);
}

/** SSE der Inventar-Änderungen, gefiltert über `match` (Board-/Karten- bzw. Vorgangs-ID). */
export function inventoryChangeSSE(
  signal: AbortSignal,
  match: (c: InventoryChange) => boolean,
  authorize: (() => Promise<boolean>) | undefined,
  quota: SseQuota,
): Response {
  return changeSSE(signal, subscribeInventoryChanges, match, authorize, quota);
}

/** Authenticated application-wide invalidation; never contains record data. */
export function appChangeSSE(signal:AbortSignal,authorize:()=>Promise<boolean>,quota:SseQuota):Response{return changeSSE(signal,cb=>subscribeAppChanges(()=>cb(undefined)),()=>true,authorize,quota);}

/** Kontingent eines angemeldeten Streams: eigenes Budget, begrenzt je Nutzer. */
export function userSseQuota(userId: number): SseQuota {
  return { budget: "authenticated", keys: [{ key: `user:${userId}`, limit: SSE_LIMITS.perUser }] };
}
