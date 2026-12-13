// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PublicNav } from "@/components/PublicNav";
import { BackLink } from "@/components/ui/BackLink";
import { makeFormGuard } from "@/lib/antispam";
import { listPortalLocations } from "@/lib/application-portal/settings";
import { StudentCardStartForm } from "@/components/portal/PortalForms";
import { PortalStart } from "@/components/portal/PortalStart";

export const dynamic = "force-dynamic";
export const metadata = { title: "Neuer Antrag — Orlina" };

export default async function NewApplicationPage() {
  const available = (await listPortalLocations()).length > 0;
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" /><div className="max-w-public">
    <BackLink href="/">Zurück</BackLink>
    <h1 className="mt-3 text-2xl font-bold text-primary">Neuen Antrag stellen</h1>
    <p className="mb-6 mt-2 max-w-prose text-base text-secondary">Als Erstes lädst du deinen Studierendenausweis hoch. Danach bekommst du deinen persönlichen Entwurfslink und füllst den Antrag Schritt für Schritt aus.</p>
    {available ? <div className="card p-5 sm:p-7"><StudentCardStartForm guard={await makeFormGuard()} /></div> : <PortalStart available={false} />}
  </div></main>;
}
