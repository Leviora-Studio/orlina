// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { PublicNav } from "@/components/PublicNav";
import { makeFormGuard } from "@/lib/antispam";
import { publicSealCertificates } from "@/lib/seal";
import { VerifyForm } from "@/components/portal/VerifyForm";
import { verifyPublicDocumentAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Antragssiegel — Orlina" };
const day = (value: Date) => value.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "long" });

/** Öffentliche Fingerabdrücke der Siegelzertifikate und Prüfung von Antrags-PDFs. */
export default async function SealPage() {
  const certificates = await publicSealCertificates();
  const active = certificates.find((row) => !row.retiredAt);
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" /><div className="max-w-public">
    <h1 className="text-2xl font-bold text-primary">Antragssiegel</h1>
    <p className="mt-2 max-w-prose text-base text-secondary">Jeder über das Antragsportal eingereichte Antrag ist als PDF gesiegelt. Jede spätere Änderung am PDF macht das Siegel ungültig. Hier findest du die Fingerabdrücke der Siegelzertifikate und kannst ein PDF prüfen.</p>
    <section className="card mt-6 space-y-4 p-6">
      <h2 className="text-lg font-semibold">Fingerabdrücke</h2>
      {certificates.length === 0 && <p className="text-sm text-muted">Es ist noch kein Siegelzertifikat hinterlegt.</p>}
      {active && <div className="rounded-xl border border-success-200 bg-success-50 p-4 text-sm"><p className="font-semibold text-success-900">Aktuelles Zertifikat</p><p className="mt-1">{active.subject}</p><p className="text-muted">Gültig seit {day(active.activatedAt)} (bis {day(active.notAfter)})</p><p className="mt-2 break-all tabular-nums text-xs text-secondary">SHA-256 {active.fingerprint}</p></div>}
      {certificates.filter((row) => row.retiredAt).map((row) => <div key={row.id} className="rounded-xl border border-subtle bg-surface-hover p-4 text-sm"><p className="font-medium">{row.subject}</p><p className="text-muted">Verwendet vom {day(row.activatedAt)} bis {day(row.retiredAt!)}</p>{row.compromisedAt && <p className="font-semibold text-red-700">Ab {day(row.compromisedAt)} nicht mehr gültig.</p>}<p className="mt-2 break-all tabular-nums text-xs text-secondary">SHA-256 {row.fingerprint}</p></div>)}
      <details className="text-sm"><summary className="cursor-pointer font-medium">So prüfst du das Siegel in Acrobat</summary><ol className="mt-2 list-decimal space-y-1 pl-5 text-secondary"><li>Öffne das PDF in Adobe Acrobat Reader und klicke oben auf „Unterschriftenbereich“.</li><li>Unter „Zertifiziert von …“ siehst du, ob das Dokument seit der Zertifizierung verändert wurde.</li><li>Über „Zertifikatdetails“ findest du den SHA-256-Fingerabdruck. Er muss mit einem Wert auf dieser Seite übereinstimmen.</li><li>Ein gelber Hinweis „Identität unbekannt“ ist bei selbst erzeugten Zertifikaten normal. Entscheidend sind der unveränderte Inhalt und der passende Fingerabdruck.</li></ol></details>
    </section>
    <section className="card mt-6 space-y-4 p-6">
      <h2 className="text-lg font-semibold">Antrag prüfen</h2>
      <p className="text-sm text-secondary">Lade einen Antrag oder einen Antragsbescheid als PDF hoch. Orlina vergleicht ihn mit den gespeicherten Prüfsummen.</p>
      <VerifyForm action={verifyPublicDocumentAction} guard={await makeFormGuard()} />
    </section>
  </div></main>;
}
