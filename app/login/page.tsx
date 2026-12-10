// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { redirect } from "next/navigation";
import { ArrowRight, BookOpenText, CalendarDays, Columns3, Lock } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { Icon } from "@/components/ui/Icon";

export const metadata = { title: "Login — Orlina" };

const ERROR_MESSAGES: Record<string, string> = {
  sso_check: "Die zentrale Anmeldung konnte nicht bestätigt werden. Bitte versuche es später erneut oder wende dich an die Administration.",
  inactive: "Dein Konto ist deaktiviert. Bitte wende dich an einen Administrator.",
  state: "Die Anmeldung ist abgelaufen. Bitte versuche es erneut.",
  callback: "Die Anmeldung konnte nicht abgeschlossen werden. Bitte erneut versuchen.",
  access_denied: "Die Anmeldung wurde abgebrochen.",
};

const HIGHLIGHTS = [
  { icon: Columns3, title: "Anträge & Boards", text: "Eingänge strukturieren, prüfen und nachvollziehbar begleiten." },
  { icon: CalendarDays, title: "Sitzungen & Beschlüsse", text: "Tagesordnungen planen, Protokolle führen und Beschlüsse dokumentieren." },
  { icon: BookOpenText, title: "Finanzen & Kassenbuch", text: "Haushaltspläne, Anweisungen und Berichte revisionssicher verwalten." },
];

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
    <main className="grid min-h-screen grid-cols-[minmax(0,1fr)] bg-app lg:grid-cols-[11fr_10fr]">
      <section className="bg-executive-navy relative hidden flex-col justify-between overflow-hidden p-12 text-white xl:p-16 lg:flex" aria-hidden="true">
        <div className="bg-executive-grid pointer-events-none absolute inset-0 opacity-60" />
        <div className="relative">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/orlina-logo-claim-dark.svg" alt="" className="-ml-2 h-14 w-auto" />
        </div>

        <div className="relative max-w-lg space-y-8">
          <div>
            <p className="text-3xl font-bold leading-tight tracking-tight text-white">
              Anträge, Sitzungen und Finanzen deines Gremiums an einem Ort.
            </p>
            <p className="mt-4 text-base leading-relaxed text-[#B8C9E5]">
              Ein aufgeräumtes Arbeitszimmer für Gremienarbeit — klar strukturiert, nachvollziehbar und gemeinsam gepflegt.
            </p>
          </div>

          <ul className="space-y-3">
            {HIGHLIGHTS.map((item) => (
              <li
                key={item.title}
                className="flex items-start gap-3.5 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3.5 backdrop-blur-xs"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#7DB4FF]/15 text-[#7DB4FF]">
                  <Icon icon={item.icon} size={18} />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">{item.title}</p>
                  <p className="mt-0.5 text-small text-[#9DB3D6]">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative flex items-center gap-2 text-small text-[#8EA2C4]">
          <Icon icon={Lock} size={14} className="text-[#7DB4FF]" />
          Anmeldung über das zentrale Gremien-Konto
        </p>
      </section>

      <section className="flex items-center justify-center px-4 py-12 sm:px-8">
        <div className="card w-full max-w-md rounded-2xl p-8 shadow-lg sm:p-10">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/orlina-logo.svg" alt="" className="h-10 w-auto" />
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-primary">Orlina</h1>
          <p className="mt-1.5 text-sm text-secondary">
            Interner Bereich — bitte anmelden
          </p>

          {msg && (
            <p role="alert" className="mt-6 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-red-700">
              {msg}
            </p>
          )}

          <a href={loginHref} className="btn-primary mt-8 h-12 w-full justify-between px-5 text-base">
            <span>Mit Gremien-Konto anmelden</span>
            <Icon icon={ArrowRight} size={18} />
          </a>

          <p className="mt-5 border-t border-subtle pt-4 text-small text-muted">
            Du wirst zur zentralen Anmeldung weitergeleitet.
          </p>
        </div>
      </section>
    </main>
  );
}
