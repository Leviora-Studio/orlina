// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { CheckCircle2, FileText, ShieldCheck, Upload } from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { BackLink } from "@/components/ui/BackLink";
import { Icon } from "@/components/ui/Icon";
import { makeFormGuard } from "@/lib/antispam";
import { listPortalLocations } from "@/lib/application-portal/settings";
import { StudentCardStartForm } from "@/components/portal/PortalForms";
import { PortalStart } from "@/components/portal/PortalStart";

export const dynamic = "force-dynamic";
export const metadata = { title: "Neuer Antrag — Orlina" };

const OVERVIEW_STEPS = [
  { icon: Upload, title: "1. Ausweis hochladen", text: "Nachweis des Studierendenstatus (bleibt intern)." },
  { icon: FileText, title: "2. Angaben & Kosten", text: "Veranstaltung, Positionen und ggf. Anlagen A/B." },
  { icon: CheckCircle2, title: "3. PDF prüfen & einreichen", text: "Fertiges PDF kontrollieren und verbindlich absenden." },
];

export default async function NewApplicationPage() {
  const available = (await listPortalLocations()).length > 0;
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" />
    <BackLink href="/">Zurück zur Übersicht</BackLink>
    <div className="mb-6 mt-3">
      <h1 className="text-2xl font-bold text-primary">Neuen Finanzantrag stellen</h1>
      <p className="mt-1.5 max-w-prose text-base text-secondary">
        Dein Antrag wird Schritt für Schritt automatisch als Entwurf gespeichert. Du kannst jederzeit unterbrechen und später weitermachen.
      </p>
    </div>
    {available ? (
      <div className="grid items-start gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="card space-y-4 p-4 sm:p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">So funktioniert’s</h2>
          <ol className="space-y-3.5 text-sm">
            {OVERVIEW_STEPS.map((item) => (
              <li key={item.title} className="flex items-start gap-2.5">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70">
                  <Icon icon={item.icon} size={16} />
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-primary">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="flex items-start gap-2 border-t border-subtle pt-3.5 text-xs text-muted">
            <Icon icon={ShieldCheck} size={14} className="mt-0.5 shrink-0 text-success-600" />
            <span>Dein Studierendenausweis bleibt intern. E-Mail-Adresse und Bankverbindung zeigt die Statusseite nicht an; sie stehen nur in deinem Antrags-PDF, das über deinen persönlichen Status-Link abrufbar ist. Gib diesen Link deshalb nicht weiter.</span>
          </div>
        </aside>
        <section className="card space-y-5 p-5 sm:p-7">
          <div className="border-b border-subtle pb-4">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-700">Schritt 1</p>
            <h2 className="mt-0.5 text-xl font-semibold text-primary">Studierendenausweis hochladen</h2>
            <p className="mt-1 text-sm text-secondary">
              Lade zuerst deinen aktuellen Studierendenausweis hoch. Danach erhältst du deinen persönlichen Entwurfslink und füllst die Antragsdaten aus.
            </p>
          </div>
          <StudentCardStartForm guard={await makeFormGuard("application-draft")} />
        </section>
      </div>
    ) : <PortalStart available={false} />}
  </main>;
}
