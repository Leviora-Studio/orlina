// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { FilePlus2, FolderOpen, Landmark, ShieldCheck } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

const tile = "card flex flex-col gap-3 p-6 transition hover:border-brand-300 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500";

/** Prüfen gesiegelter Antrags-PDFs und Bescheide; auch verfügbar, wenn gerade keine Antragstellung möglich ist. */
function VerifyTile() {
  return <Link href="/antragssiegel" className={`${tile} sm:col-span-2 sm:flex-row sm:items-start sm:gap-4`}>
    <Icon icon={ShieldCheck} className="h-6 w-6 shrink-0 text-brand-600" />
    <span className="flex flex-col gap-1"><span className="text-lg font-semibold text-primary">Antrag oder Bescheid prüfen</span><span className="text-sm text-secondary">Prüfe, ob ein Antrags-PDF oder ein Antragsbescheid echt und unverändert ist, und sieh dir die Fingerabdrücke der Siegelzertifikate an.</span></span>
  </Link>;
}

/** Öffentliches Beschlussregister (nur wenn freigeschaltet; ggf. auf eigener Domain). */
function ResolutionsTile({ href }: { href: string }) {
  return <a href={href} className={`${tile} sm:col-span-2 sm:flex-row sm:items-start sm:gap-4`}>
    <Icon icon={Landmark} className="h-6 w-6 shrink-0 text-brand-600" />
    <span className="flex flex-col gap-1"><span className="text-lg font-semibold text-primary">Beschlussregister ansehen</span><span className="text-sm text-secondary">Alle veröffentlichten Beschlüsse durchsuchen, nach Unterregister filtern und sehen, was aktuell in Kraft ist.</span></span>
  </a>;
}

/** Einstieg des Antragsportals: neuer Antrag, Entwurf fortsetzen, ein Dokument prüfen oder das Beschlussregister. */
export function PortalStart({ available, resolutionsHref }: { available: boolean; resolutionsHref?: string | null }) {
  if (!available) return <div className="grid gap-4 sm:grid-cols-2">
    <div className="card px-6 py-10 text-center text-sm text-muted sm:col-span-2">Aktuell ist keine Antragstellung möglich.</div>
    <VerifyTile />
    {resolutionsHref && <ResolutionsTile href={resolutionsHref} />}
  </div>;
  return <div className="grid gap-4 sm:grid-cols-2">
    <Link href="/antrag/neu" className={tile}><Icon icon={FilePlus2} className="h-6 w-6 text-brand-600" /><span className="text-lg font-semibold text-primary">Neuen Antrag stellen</span><span className="text-sm text-secondary">Schritt für Schritt: Ausweis, Angaben, Kosten. Am Ende prüfst du das fertige PDF und reichst verbindlich ein.</span></Link>
    <Link href="/antrag/fortsetzen" className={tile}><Icon icon={FolderOpen} className="h-6 w-6 text-brand-600" /><span className="text-lg font-semibold text-primary">Antragsentwurf fortsetzen</span><span className="text-sm text-secondary">Mit deinem Entwurfslink machst du dort weiter, wo du aufgehört hast. Entwürfe bleiben 30 Tage nach der letzten Änderung gespeichert.</span></Link>
    <VerifyTile />
    {resolutionsHref && <ResolutionsTile href={resolutionsHref} />}
  </div>;
}
