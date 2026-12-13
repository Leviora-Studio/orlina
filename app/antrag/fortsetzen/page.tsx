// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PublicNav } from "@/components/PublicNav";
import { BackLink } from "@/components/ui/BackLink";
import { ContinueDraftForm } from "@/components/portal/PortalForms";

export const metadata = { title: "Antragsentwurf fortsetzen — Orlina" };

export default function ContinueDraftPage() {
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" /><div className="max-w-public">
    <BackLink href="/">Zurück</BackLink>
    <h1 className="mt-3 text-2xl font-bold text-primary">Antragsentwurf fortsetzen</h1>
    <p className="mb-6 mt-2 max-w-prose text-base text-secondary">Füge deinen Entwurfslink ein. Du findest ihn in deinem gespeicherten PDF „Entwurfslink“ oder dort, wo du ihn kopiert hast.</p>
    <div className="card p-5 sm:p-7"><ContinueDraftForm /></div>
  </div></main>;
}
