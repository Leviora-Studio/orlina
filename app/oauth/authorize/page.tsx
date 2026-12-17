// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getAccessibleBoards } from "@/lib/authz";
import { consumePendingAuthorization, readPendingAuthorization, storePendingAuthorization, validateAuthorization } from "@/lib/mcp-oauth";
import { MAX_LOGIN_NEXT_BYTES } from "@/lib/auth/session";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { consentAction } from "./actions";
import { McpConsent } from "@/components/McpConsent";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Anwendung verbinden — Orlina",
  referrer: "no-referrer" as const,
};
export default async function AuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const input = await searchParams;
  const pendingKey = typeof input.pending === "string" && Object.keys(input).length === 1 ? input.pending : null;
  const rawAuth = pendingKey ? readPendingAuthorization(pendingKey) : input;
  const auth = rawAuth ? await validateAuthorization(rawAuth) : null;
  if (!auth)
    return (
      <main className="flex min-h-screen items-center justify-center bg-app px-4 py-12">
        <div className="card w-full max-w-md rounded-2xl p-8 text-center shadow-lg">
          <h1 className="text-xl font-bold text-primary">Ungültige Verbindungsanfrage</h1>
          <p className="mt-3 text-sm text-secondary">
            Bitte starte die Verbindung erneut aus deiner Anwendung.
          </p>
        </div>
      </main>
    );
  const user = await getCurrentUser();
  if (!user) {
    const query = new URLSearchParams(Object.entries(auth.request));
    const direct = `/oauth/authorize?${query}`;
    let next: string;
    if (pendingKey) {
      next = `/oauth/authorize?pending=${pendingKey}`;
    } else if (Buffer.byteLength(direct, "utf8") <= MAX_LOGIN_NEXT_BYTES) {
      next = direct;
    } else {
      const ipKey = await clientKey("mcp-pending-auth");
      const stored = rateLimit(ipKey, 30, 60_000) ? storePendingAuthorization(auth.request, ipKey) : null;
      if (!stored) {
        return (
          <main className="flex min-h-screen items-center justify-center bg-app px-4 py-12">
            <div className="card w-full max-w-md rounded-2xl p-8 text-center shadow-lg">
              <h1 className="text-xl font-bold text-primary">Zu viele Verbindungsanfragen</h1>
              <p className="mt-3 text-sm text-secondary">
                Bitte warte einen Moment und starte die Verbindung erneut aus deiner Anwendung.
              </p>
            </div>
          </main>
        );
      }
      next = `/oauth/authorize?pending=${stored}`;
    }
    redirect(
      `/api/auth/login?next=${encodeURIComponent(next)}`,
    );
  }
  if (pendingKey) consumePendingAuthorization(pendingKey);
  const boards = (await getAccessibleBoards(user)).map((b) => ({
    id: b.id,
    name: b.name,
  }));
  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <div className="card overflow-hidden rounded-2xl shadow-lg">
        <div className="bg-executive-navy px-6 py-5 text-white">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/orlina-mark-dark.svg" alt="" className="h-9 w-9" />
            <h1 className="text-xl font-bold tracking-tight">Mit Orlina verbinden</h1>
          </div>
          <p className="mt-3 break-words text-sm text-[#D6E2F5]">
            <strong className="font-semibold text-white">{auth.client.name}</strong> möchte auf dein Orlina-Konto zugreifen.
          </p>
        </div>
        <div className="space-y-6 p-6">
          <div className="rounded-xl border border-subtle bg-neutral-50 px-4 py-3 text-small">
            <p className="break-all text-secondary">
              Ziel: <span className="font-medium text-primary">{new URL(auth.request.redirect_uri).origin}</span>
            </p>
            <p className="mt-1 text-muted">
              Angemeldet als {user.name ?? user.username}. Der Anwendungsname wird vom Anbieter angegeben.
            </p>
          </div>
          <McpConsent
            boards={boards}
            action={consentAction.bind(
              null,
              user.id,
              Date.now() + 10 * 60_000,
              auth.request,
            )}
          />
        </div>
      </div>
    </main>
  );
}
