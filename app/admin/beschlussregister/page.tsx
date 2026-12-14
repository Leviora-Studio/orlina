// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { asc, count, isNull } from "drizzle-orm";
import { ArrowDown, ArrowUp, ChevronRight, ExternalLink } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { resolutionRegisterAccess, resolutionRegisters, resolutions } from "@/lib/db/schema";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { formatResolutionNumber } from "@/lib/resolutions/numbering";
import { resolutionsHref } from "@/lib/resolutions/hosts";
import { ConfirmButton } from "@/components/ConfirmButton";
import { Icon } from "@/components/ui/Icon";
import { StatusPill } from "@/components/ui/Badge";
import { CreateRegisterForm } from "@/components/resolutions/AdminForms";
import { createRegisterAction, moveRegisterAction, setResolutionsPublicAction } from "./actions";

export const metadata = { title: "Beschlussregister — Admin" };

export default async function AdminResolutionsPage() {
  await requireAdmin();
  const enabled = await resolutionsPublic();
  const registers = await db
    .select({
      id: resolutionRegisters.id, name: resolutionRegisters.name, description: resolutionRegisters.description,
      prefix: resolutionRegisters.numberPrefix, separator: resolutionRegisters.numberSeparator, padding: resolutionRegisters.numberPadding,
      code: resolutionRegisters.numberCode, next: resolutionRegisters.numberNext,
    })
    .from(resolutionRegisters)
    .where(isNull(resolutionRegisters.deletedAt))
    .orderBy(asc(resolutionRegisters.position), asc(resolutionRegisters.name));
  const decisionCounts = new Map((await db.select({ id: resolutions.registerId, total: count() }).from(resolutions).where(isNull(resolutions.deletedAt)).groupBy(resolutions.registerId)).map((row) => [row.id, row.total]));
  const grants = new Map((await db.select({ id: resolutionRegisterAccess.registerId, total: count() }).from(resolutionRegisterAccess).groupBy(resolutionRegisterAccess.registerId)).map((row) => [row.id, row.total]));

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Beschlussregister</h2>
        <p className="mt-1 text-sm text-secondary">Das Beschlussregister sammelt alle Beschlüsse in Unterregistern, etwa je Standort und für das Gesamtgremium. Unterregister, ihre Beschlussnummern und Freigaben richtest nur du als Admin hier ein. Berechtigte pflegen die Beschlüsse intern unter „Beschlussregister“.</p>
      </div>

      <section className="card space-y-3 p-5">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Öffentliche Sichtbarkeit</h3>
            <StatusPill tone={enabled ? "success" : "neutral"}>{enabled ? "öffentlich sichtbar" : "nicht öffentlich"}</StatusPill>
          </div>
          <p className="mt-1 text-sm text-secondary">Öffentlich erscheint ein gemeinsames Beschlussregister mit allen als öffentlich markierten Beschlüssen; Besucher können nach Unterregistern filtern. Ohne Unterregister steht dort „Aktuell sind keine Beschlüsse veröffentlicht“.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ConfirmButton
            action={setResolutionsPublicAction.bind(null, !enabled)}
            label={enabled ? "Öffentliche Ansicht ausschalten" : "Öffentlich sichtbar schalten"}
            className={enabled ? "btn-secondary" : "btn-primary"}
            title={enabled ? "Beschlussregister verbergen" : "Beschlussregister öffentlich zeigen"}
            message={enabled ? "Die öffentliche Seite des Beschlussregisters und der Link im Antragsportal verschwinden. Intern bleibt alles unverändert." : "Alle als öffentlich markierten Beschlüsse werden ohne Anmeldung sichtbar. Interne Notizen und nicht öffentliche Beschlüsse bleiben intern."}
            confirmLabel="Bestätigen"
            requireTyped={enabled ? "VERBERGEN" : "ÖFFENTLICH"}
          />
          {enabled && <a href={resolutionsHref()} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-sm text-link hover:underline">Öffentliche Ansicht öffnen <Icon icon={ExternalLink} size={14} /></a>}
        </div>
      </section>

      <section className="card p-5">
        <h3 className="font-semibold">Unterregister <span className="font-normal tabular-nums text-muted">· {registers.length}</span></h3>
        {registers.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Noch kein Unterregister angelegt.</p>
        ) : (
          <ul className="mt-3 divide-y divide-subtle">
            {registers.map((register, index) => (
              <li key={register.id} className="flex items-center gap-3 py-3">
                <div className="flex shrink-0 flex-col">
                  <form action={moveRegisterAction.bind(null, register.id, "up")}><button className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-primary disabled:opacity-30" disabled={index === 0} aria-label={`${register.name} nach oben`}><Icon icon={ArrowUp} size={14} /></button></form>
                  <form action={moveRegisterAction.bind(null, register.id, "down")}><button className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-primary disabled:opacity-30" disabled={index === registers.length - 1} aria-label={`${register.name} nach unten`}><Icon icon={ArrowDown} size={14} /></button></form>
                </div>
                <Link href={`/admin/beschlussregister/${register.id}`} className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg px-2 py-1 hover:bg-surface-hover">
                  <span className="min-w-0">
                    <span className="block break-words font-medium text-primary">{register.name}</span>
                    <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-small text-muted">
                      <span>Nächste Nummer <span className="whitespace-nowrap font-medium tabular-nums text-secondary">{formatResolutionNumber(register, register.next)}</span></span>
                      <span className="whitespace-nowrap tabular-nums">{decisionCounts.get(register.id) ?? 0} {decisionCounts.get(register.id) === 1 ? "Beschluss" : "Beschlüsse"}</span>
                      <span className="whitespace-nowrap tabular-nums">{grants.get(register.id) ?? 0} {grants.get(register.id) === 1 ? "Freigabe" : "Freigaben"}</span>
                    </span>
                  </span>
                  <Icon icon={ChevronRight} className="shrink-0 text-disabled" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <h3 className="font-semibold">Unterregister anlegen</h3>
        <CreateRegisterForm action={createRegisterAction} />
      </section>
    </div>
  );
}
