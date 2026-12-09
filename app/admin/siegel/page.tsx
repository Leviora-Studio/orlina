// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { listSealCertificates } from "@/lib/seal";
import { getReceiptBranding } from "@/lib/receipt-branding";
import { CompromiseSealForm, GenerateSealForm, UploadSealForm } from "@/components/admin/SealForms";

const date = (value: Date) => value.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin" });

/** Wann „kompromittiert“ angebracht ist; für einen normalen Wechsel genügt ein neues Zertifikat. */
function SealCompromiseHelp() {
  return <details className="text-sm">
    <summary className="cursor-pointer font-medium">Wann markiere ich ein Zertifikat als kompromittiert?</summary>
    <div className="mt-2 space-y-2 text-secondary">
      <p>Nur wenn der private Schlüssel in fremde Hände geraten sein könnte, zum Beispiel:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Der Server oder ein Backup wurde kompromittiert und dabei waren Datenbank und <code>ENCRYPTION_KEY</code> zugänglich.</li>
        <li>Eine exportierte .p12-Datei ist mitsamt Passwort abhandengekommen.</li>
        <li>Eine Person, die nicht mehr dabei ist, hatte Zugriff auf Schlüssel oder Serverkonfiguration.</li>
        <li>Es tauchen gesiegelte PDFs auf, die Orlina nicht kennt.</li>
      </ul>
      <p>Für einen normalen Wechsel (neue Organisation, Ablauf, DFN-Zertifikat) erzeugst oder lädst du einfach ein neues Zertifikat hoch. Das alte wird stillgelegt, seine Siegel bleiben gültig.</p>
      <p>Die Markierung legt das Zertifikat sofort still. Erzeuge oder lade deshalb zuerst ein neues hoch, sonst werden neue Anträge bis dahin ungesiegelt angenommen. Danach zeigen die Prüfung und die Kartenansicht bei damit gesiegelten Anträgen einen Warnhinweis; maßgeblich bleibt die in Orlina gespeicherte Prüfsumme. Ein Zertifikat aus der DFN-PKI lässt du zusätzlich über das Rechenzentrum sperren. Die Markierung lässt sich nicht zurücknehmen.</p>
    </div>
  </details>;
}

/** Siegelzertifikat der Instanz (Antragsportal, docs/ANTRAGSPORTAL_PLAN.md Phase 3). */
export default async function SealPage() {
  await requireAdmin();
  const certificates = await listSealCertificates();
  const active = certificates.find((row) => !row.retiredAt && row.notAfter.getTime() > Date.now());
  const branding = await getReceiptBranding();
  return <div className="mx-auto max-w-3xl space-y-6">
    <div><h2 className="text-xl font-semibold">Antragssiegel</h2><p className="mt-1 text-sm text-slate-500">Orlina siegelt jedes über das Antragsportal eingereichte Antrags-PDF. Jede spätere Änderung am PDF macht das Siegel ungültig. Fingerabdrücke stehen öffentlich unter <Link className="text-link" href="/antragssiegel">Antragssiegel</Link>.</p></div>
    {!active && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Es ist kein gültiges Siegelzertifikat aktiv. Anträge werden angenommen, aber nicht gesiegelt; ein nachträgliches Siegeln ist nicht möglich.</p>}
    {active && <section className="card space-y-1 p-5"><h3 className="font-semibold">Aktives Zertifikat</h3><p className="text-sm">{active.subject}</p><p className="text-sm text-slate-500">Gültig {date(active.notBefore)} bis {date(active.notAfter)} · {active.source === "generated" ? "von Orlina erzeugt" : "hochgeladen"}</p><p className="break-all font-mono text-xs">SHA-256 {active.fingerprintSha256}</p></section>}
    <section className="card space-y-3 p-5"><h3 className="font-semibold">Zertifikat erzeugen</h3><GenerateSealForm organization={branding.organization === "Orlina" ? "" : branding.organization} hasActive={!!active} /></section>
    <section className="card space-y-3 p-5"><h3 className="font-semibold">Zertifikat hochladen</h3><UploadSealForm /></section>
    {certificates.length > 0 && <section className="card space-y-4 p-5"><h3 className="font-semibold">Alle Zertifikate</h3><SealCompromiseHelp />{certificates.map((row) => <div key={row.id} className="border-t border-subtle pt-3 first:border-0 first:pt-0"><p className="text-sm font-medium">{row.subject}{row.compromisedAt ? <span className="ml-2 text-red-700">kompromittiert seit {date(row.compromisedAt)}</span> : row.retiredAt ? <span className="ml-2 text-slate-500">stillgelegt seit {date(row.retiredAt)}</span> : <span className="ml-2 text-green-700">aktiv</span>}</p><p className="text-xs text-slate-500">Aktiviert {date(row.activatedAt)} · gültig bis {date(row.notAfter)}</p><p className="break-all font-mono text-xs">{row.fingerprintSha256}</p>{!row.compromisedAt && <CompromiseSealForm id={row.id} />}</div>)}</section>}
  </div>;
}
