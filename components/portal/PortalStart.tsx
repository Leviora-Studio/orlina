// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { ArrowRight, FilePlus2, FolderOpen, Landmark, ShieldCheck } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

const tile =
  "card group flex flex-col gap-3.5 p-6 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500";
const medallion =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70 transition-colors duration-fast group-hover:bg-brand-600 group-hover:text-white group-hover:ring-brand-600";

/** Prüfen gesiegelter Antrags-PDFs und Bescheide; auch verfügbar, wenn gerade keine Antragstellung möglich ist. */
function VerifyTile() {
  return (
    <Link href="/antragssiegel" className={`${tile} sm:col-span-2 sm:flex-row sm:items-start sm:gap-4`}>
      <span className={medallion}>
        <Icon icon={ShieldCheck} size={22} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2 text-lg font-semibold text-primary transition-colors group-hover:text-brand-700">
          Antrag oder Bescheid prüfen
          <Icon icon={ArrowRight} size={16} className="shrink-0 text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-brand-600" />
        </span>
        <span className="text-sm text-secondary">
          Prüfe, ob ein Antrags-PDF oder ein Antragsbescheid echt und unverändert ist, und sieh dir die Fingerabdrücke der Siegelzertifikate an.
        </span>
      </span>
    </Link>
  );
}

/** Öffentliches Beschlussregister (nur wenn freigeschaltet; ggf. auf eigener Domain). */
function ResolutionsTile({ href }: { href: string }) {
  return (
    <a href={href} className={`${tile} sm:col-span-2 sm:flex-row sm:items-start sm:gap-4`}>
      <span className={medallion}>
        <Icon icon={Landmark} size={22} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-center justify-between gap-2 text-lg font-semibold text-primary transition-colors group-hover:text-brand-700">
          Beschlussregister ansehen
          <Icon icon={ArrowRight} size={16} className="shrink-0 text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-brand-600" />
        </span>
        <span className="text-sm text-secondary">
          Alle veröffentlichten Beschlüsse durchsuchen, nach Unterregister filtern und sehen, was aktuell in Kraft ist.
        </span>
      </span>
    </a>
  );
}

/** Einstieg des Antragsportals: neuer Antrag, Entwurf fortsetzen, ein Dokument prüfen oder das Beschlussregister. */
export function PortalStart({ available, resolutionsHref }: { available: boolean; resolutionsHref?: string | null }) {
  if (!available)
    return (
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="card px-6 py-10 text-center text-sm text-muted sm:col-span-2">
          Aktuell ist keine Antragstellung möglich.
        </div>
        <VerifyTile />
        {resolutionsHref && <ResolutionsTile href={resolutionsHref} />}
      </div>
    );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Link href="/antrag/neu" className={tile}>
        <span className="flex items-center justify-between">
          <span className={medallion}>
            <Icon icon={FilePlus2} size={22} />
          </span>
          <Icon icon={ArrowRight} size={16} className="text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-brand-600" />
        </span>
        <span className="text-lg font-semibold text-primary transition-colors group-hover:text-brand-700">
          Neuen Antrag stellen
        </span>
        <span className="text-sm text-secondary">
          Schritt für Schritt: Ausweis, Angaben, Kosten. Am Ende prüfst du das fertige PDF und reichst verbindlich ein.
        </span>
      </Link>
      <Link href="/antrag/fortsetzen" className={tile}>
        <span className="flex items-center justify-between">
          <span className={medallion}>
            <Icon icon={FolderOpen} size={22} />
          </span>
          <Icon icon={ArrowRight} size={16} className="text-disabled transition-transform duration-fast group-hover:translate-x-0.5 group-hover:text-brand-600" />
        </span>
        <span className="text-lg font-semibold text-primary transition-colors group-hover:text-brand-700">
          Antragsentwurf fortsetzen
        </span>
        <span className="text-sm text-secondary">
          Mit deinem Entwurfslink machst du dort weiter, wo du aufgehört hast. Entwürfe bleiben 30 Tage nach der letzten Änderung gespeichert.
        </span>
      </Link>
      <VerifyTile />
      {resolutionsHref && <ResolutionsTile href={resolutionsHref} />}
    </div>
  );
}
