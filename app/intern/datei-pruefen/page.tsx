// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { requireUser } from "@/lib/auth";
import { PageHeader } from "@/components/ui/PageHeader";
import { VerifyForm } from "@/components/portal/VerifyForm";
import { verifyInternalDocumentAction } from "./actions";

export const metadata = { title: "Datei prüfen — Orlina" };

/** Werkzeug „Datei prüfen“: Echtheit eines Antrags-PDFs oder Antragsbescheids. */
export default async function VerifyFilePage() {
  await requireUser();
  return <div className="mx-auto max-w-3xl">
    <PageHeader title="Datei prüfen" meta={<span>Antrags-PDFs und Antragsbescheide aus dem Antragsportal</span>} />
    <section className="card space-y-4 p-6"><p className="text-sm text-secondary">Lade ein PDF hoch, das dir z. B. per Mail geschickt wurde. Orlina sagt dir, ob es echt und aktuell ist, und verlinkt die Karte, wenn du Zugriff auf das Board hast.</p><VerifyForm action={verifyInternalDocumentAction} /></section>
  </div>;
}
