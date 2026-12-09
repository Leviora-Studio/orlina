// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";

export const metadata = { title: "Login — Orlina" };

const ERROR_MESSAGES: Record<string, string> = {
  sso_check: "Die zentrale Anmeldung konnte nicht bestätigt werden. Bitte versuche es später erneut oder wende dich an die Administration.",
  inactive: "Dein Konto ist deaktiviert. Bitte wende dich an einen Administrator.",
  state: "Die Anmeldung ist abgelaufen. Bitte versuche es erneut.",
  callback: "Die Anmeldung konnte nicht abgeschlossen werden. Bitte erneut versuchen.",
  access_denied: "Die Anmeldung wurde abgebrochen.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const user = await getCurrentUser();
  if (user) redirect("/intern");

  const { error, next } = await searchParams;
  const msg = error ? (ERROR_MESSAGES[error] ?? "Anmeldung fehlgeschlagen.") : null;
  const loginHref = `/api/auth/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;

  return (
    <main className="grid min-h-screen grid-cols-[minmax(0,1fr)] lg:grid-cols-[5fr_7fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-brand-800 p-12 text-white lg:flex" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/orlina-logo-white.svg" alt="" className="-ml-3 h-14 w-auto self-start" />
        <div className="max-w-md">
          <p className="text-3xl font-semibold leading-tight">Anträge, Sitzungen und Finanzen deines Gremiums an einem Ort.</p>
          <p className="mt-4 text-base text-brand-100">Kanban-Boards, Tagesordnungen, Haushaltsplan und Kassenbuch — nachvollziehbar und gemeinsam gepflegt.</p>
        </div>
        <p className="text-small text-brand-200">Anmeldung über das zentrale Gremien-Konto</p>
      </section>
      <section className="flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-sm">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/brand/orlina-mark.svg"
            alt=""
            className="mb-6 h-14 w-14 lg:hidden"
          />
          <h1 className="text-2xl font-bold text-primary">Orlina</h1>
          <p className="mt-1 text-sm text-secondary">
            Interner Bereich — bitte anmelden
          </p>

          {msg && (
            <p role="alert" className="mt-6 rounded-lg border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-red-700">{msg}</p>
          )}

          <a href={loginHref} className="btn-primary mt-8 h-12 w-full text-base">
            Mit Gremien-Konto anmelden
          </a>
          <p className="mt-4 text-small text-muted">
            Du wirst zur zentralen Anmeldung weitergeleitet.
          </p>
        </div>
      </section>
    </main>
  );
}
