// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LiveRefreshGuard } from "@/lib/live-refresh-guard";
import { registerRefreshCoordinator } from "@/lib/live-refresh-client";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
// lib/app-realtime.ts bündelt DB-Benachrichtigungen mit 750 ms Verzögerung;
// 3 s decken eigene Schreibvorgänge zuverlässig ab, ohne echte fremde
// Änderungen kurz danach zu unterdrücken.
const SELF_ECHO_WINDOW_MS = 3000;
const SELF_MUTATION_CHANNEL = "orlina-self-mutation";

function isMutatingFetch(input: RequestInfo | URL, init?: RequestInit): boolean {
  const method = (init?.method ?? (typeof Request !== "undefined" && input instanceof Request ? input.method : "GET")).toUpperCase();
  return MUTATION_METHODS.has(method);
}

/** One protected subscription per tab. All refreshes share the same draft guard. */
export function AppLiveRefresh() {
  const pathname = usePathname();
  const router = useRouter();
  const [waiting, setWaiting] = useState(false);
  const request = useRef<(announce?: boolean) => void>(() => {});
  const guard = useRef<LiveRefreshGuard | null>(null);
  const protectedPage = /^\/(intern|admin|finanzen|vorlagen)(\/|$)/.test(pathname);

  useEffect(() => {
    guard.current = new LiveRefreshGuard();
    let pending = false;
    let announceChange = false;
    let draftSince = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    let lastRefresh = 0;
    let lastInput = 0;
    let inFlightMutations = 0;
    let selfEchoUntil = 0;

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel === "function") {
        channel = new BroadcastChannel(SELF_MUTATION_CHANNEL);
        channel.onmessage = () => {
          selfEchoUntil = Math.max(selfEchoUntil, Date.now() + SELF_ECHO_WINDOW_MS);
        };
      }
    } catch {
      channel = null;
    }

    const markSelfMutation = () => {
      selfEchoUntil = Math.max(selfEchoUntil, Date.now() + SELF_ECHO_WINDOW_MS);
      try {
        channel?.postMessage({ at: Date.now() });
      } catch {
        /* ignore */
      }
    };

    const isSelfEcho = () => inFlightMutations > 0 || Date.now() < selfEchoUntil;

    // Eigene Server Actions / API-Schreibzugriffe erkennen, damit das eigene
    // app_change-Echo beim Alleinarbeiten niemals das „Neue Änderungen“-Popup auslöst.
    const originalFetch = typeof window !== "undefined" ? window.fetch : undefined;
    let patchedFetch = false;
    if (originalFetch) {
      try {
        window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
          if (!isMutatingFetch(input, init)) return originalFetch.call(window, input, init);
          inFlightMutations++;
          markSelfMutation();
          const result = originalFetch.call(window, input, init);
          const settle = () => {
            inFlightMutations = Math.max(0, inFlightMutations - 1);
            markSelfMutation();
          };
          Promise.resolve(result).then(settle, settle);
          return result;
        }) as typeof window.fetch;
        patchedFetch = true;
      } catch {
        patchedFetch = false;
      }
    }

    const flush = () => {
      timer = undefined;
      if (!pending) return;
      if (document.visibilityState !== "visible" || !navigator.onLine) {
        setWaiting(false);
        return;
      }
      const blocked = guard.current!.blocked();
      if (blocked || Date.now() - lastInput < 1000) {
        const draft = guard.current!.hasDraft();
        if (draft && !draftSince) draftSince = Date.now();
        if (!draft) {
          draftSince = 0;
          announceChange = false;
        }
        setWaiting(announceChange && draft && Date.now() - draftSince >= 1500);
        timer = setTimeout(flush, 750);
        return;
      }
      const remaining = 1500 - (Date.now() - lastRefresh);
      if (remaining > 0) {
        timer = setTimeout(flush, remaining);
        return;
      }
      pending = false;
      announceChange = false;
      draftSince = 0;
      setWaiting(false);
      lastRefresh = Date.now();
      guard.current!.clear();
      router.refresh();
    };

    const queue = (announce = false) => {
      pending = true;
      // Hinweis nur dann aktivieren, wenn eine fremde Änderung eintrifft,
      // während bereits ein ungespeicherter Entwurf besteht.
      if (announce && !isSelfEcho() && guard.current!.hasDraft()) {
        announceChange = true;
      }
      if (!timer) timer = setTimeout(flush, 350);
    };
    request.current = queue;

    const unregister = registerRefreshCoordinator((announce = false) => queue(announce));
    const capture = (e: Event) => guard.current!.capture(e.target);
    const change = (e: Event) => {
      lastInput = Date.now();
      guard.current!.change(e.target);
    };
    const down = (e: Event) => {
      guard.current!.pointerDown = true;
      capture(e);
    };
    const up = () => {
      guard.current!.pointerDown = false;
      lastInput = Date.now();
    };
    const submit = () => markSelfMutation();
    const reset = (e: Event) => {
      if (e.target instanceof HTMLFormElement) {
        const form = e.target;
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => guard.current!.reset(form), 0);
      }
    };
    const visible = () => {
      if (document.visibilityState === "visible") queue(false);
    };

    document.addEventListener("focusin", capture, true);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    document.addEventListener("input", change, true);
    document.addEventListener("change", change, true);
    document.addEventListener("submit", submit, true);
    document.addEventListener("reset", reset, true);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("blur", up);
    window.addEventListener("online", visible);

    return () => {
      unregister();
      if (timer) clearTimeout(timer);
      if (resetTimer) clearTimeout(resetTimer);
      if (patchedFetch && originalFetch) {
        try {
          window.fetch = originalFetch;
        } catch {
          /* ignore */
        }
      }
      try {
        channel?.close();
      } catch {
        /* ignore */
      }
      document.removeEventListener("focusin", capture, true);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
      document.removeEventListener("input", change, true);
      document.removeEventListener("change", change, true);
      document.removeEventListener("submit", submit, true);
      document.removeEventListener("reset", reset, true);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      window.removeEventListener("blur", up);
      window.removeEventListener("online", visible);
    };
  }, [router]);

  useEffect(() => {
    guard.current?.clear();
    setWaiting(false);
  }, [pathname]);

  useEffect(() => {
    if (!protectedPage) return;
    let stream: EventSource | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      if (closed) return;
      stream = new EventSource("/api/app/stream");
      stream.onmessage = () => request.current(true);
      stream.onopen = () => request.current(false);
      stream.onerror = () => {
        if (stream?.readyState === EventSource.CLOSED) request.current(false);
        if (stream?.readyState === EventSource.CLOSED && !retry) {
          retry = setTimeout(() => {
            retry = undefined;
            connect();
          }, 30000);
        }
      };
    };
    connect();
    return () => {
      closed = true;
      stream?.close();
      if (retry) clearTimeout(retry);
    };
  }, [protectedPage]);

  return waiting ? (
    <div
      role="status"
      className="fixed inset-x-4 bottom-24 z-live mx-auto flex max-w-md animate-rise-in items-start gap-3 rounded-2xl bg-neutral-900 px-4 py-3 text-sm text-white shadow-lg md:bottom-6"
    >
      <svg
        aria-hidden
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mt-0.5 shrink-0 text-brand-300"
      >
        <path d="M3 12a9 9 0 0 1 15-6.7L21 8" />
        <path d="M21 3v5h-5" />
        <path d="M21 12a9 9 0 0 1-15 6.7L3 16" />
        <path d="M8 16H3v5" />
      </svg>
      <div>
        <p className="font-semibold">Neue Änderungen verfügbar</p>
        <p className="mt-0.5 text-neutral-300">
          Deine Eingaben bleiben erhalten. Nach dem Speichern oder Verwerfen wird automatisch aktualisiert.
        </p>
      </div>
    </div>
  ) : null;
}
