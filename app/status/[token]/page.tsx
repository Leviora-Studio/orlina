// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { FilePlus2 } from "lucide-react";
import { notFound } from "next/navigation";
import { AttachmentLink } from "@/components/pdf/AttachmentLink";
import { OriginalInvoiceLink } from "@/components/e-invoice/InvoiceInfo";
import { publicBaseUrl } from "@/lib/public-api";
import { formatDateTime } from "@/lib/dates";
import { PublicUploadForm } from "@/components/PublicUploadForm";
import { PublicSubmitForm } from "@/components/PublicSubmitForm";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ScrollToTop } from "@/components/ScrollToTop";
import { StatusLinkBox } from "@/components/StatusLinkBox";
import { getApplicationStatusByToken } from "@/lib/public-status";
import { PublicUploadScope } from "@/components/PublicUploadScope";
import { formatCents } from "@/lib/money";
import { PublicGate } from "@/components/PublicGate";
import { portalPublicView } from "@/lib/application-portal/public-view";
import { PortalStatusSection } from "@/components/portal/PortalStatusSection";
import { RECEIPT_TITLE_NOTICE } from "@/lib/application-portal/item-plan";
import { receiptCandidates } from "@/lib/application-portal/receipt-items";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Status deines Antrags — Orlina",
  // Tokengebundene Seite: nicht in Suchmaschinen aufnehmen (geheimer Link).
  robots: { index: false, follow: false },
};

function fmt(d: Date) {
  return formatDateTime(d, "long");
}

export default async function StatusPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  // Gemeinsamer Loader mit der öffentlichen API — was dort nicht drinsteht,
  // ist auch hier nicht sichtbar (und umgekehrt). `undefined` deckt beides ab:
  // unbekannter Token UND Feedback-Token (Feedback hat eine eigene Seite).
  const antrag = await getApplicationStatusByToken(token);
  if (!antrag) notFound();

  const isArchived = antrag.archived;
  const { canResubmit, canReceipt } = antrag;

  const link = `${publicBaseUrl()}/status/${token}`;
  // Antragsportal: eigene Sicht auf Angaben, Fassungen, Bescheid und Aktionen.
  const portal = await portalPublicView(token);
  // Portal-Anträge zeigen ihre Antrags-PDFs im eigenen Bereich (mit Fassungen); hier nur übrige Dateien.
  const documents = portal ? antrag.documents.filter((d) => d.kind !== "finance_request") : antrag.documents;
  // Quittungen werden einem oder mehreren Kostenpositionen zugeordnet (Vorsortierung fürs Gremium).
  const receiptItems = portal ? receiptCandidates(portal.items.map((item, index) => ({ ...item, number: index + 1 }))).map((item) => ({ id: item.id, number: item.number, label: item.label, productName: item.productName, budgetTitle: item.budgetTitle })) : [];

  return (
    // Etwas breiter als die übrigen öffentlichen Seiten: Der Status-Link oben
    // ist lang und soll neben dem PDF-Button nicht auf drei Zeilen umbrechen.
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicUploadScope>
      <LiveRefresh src={`/api/status/${token}/stream`} />
      <ScrollToTop />

      {/* Zuerst der Status-Link: ohne ihn findet der Antragsteller seinen
          Antrag nicht wieder (kein Mailversand). Deshalb ganz oben. */}
      <StatusLinkBox link={link} pdfHref={`/status/${token}/pdf`} />

      <h1 className="mt-8 text-2xl font-bold tracking-tight text-primary">Status deines Antrags</h1>

      <div className="card mt-5 space-y-4 p-6">
        {antrag.number && (
          <div>
            <div className="text-xs font-medium text-muted">
              Antragsnummer
            </div>
            <div className="mt-0.5 inline-flex items-center rounded-md bg-brand-50 px-2 py-0.5 tabular-nums text-base font-semibold text-brand-800 ring-1 ring-inset ring-brand-200/80">
              {antrag.number}
            </div>
          </div>
        )}
        <div>
          <div className="text-xs font-medium text-muted">
            Antragsgegenstand
          </div>
          <div className="text-lg font-medium text-primary">{antrag.title}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-muted">
            Antragsteller
          </div>
          <div>{antrag.applicant}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-muted">
            Aktueller Status
          </div>
          <div className="mt-1 inline-flex h-8 items-center gap-2 rounded-full bg-brand-50 px-3.5 text-sm font-semibold text-brand-800 ring-1 ring-inset ring-brand-200"><span className="h-2 w-2 rounded-full bg-brand-600" aria-hidden />
            {antrag.statusName ?? "—"}
          </div>
          {antrag.resubmittedAt && (
            <div className="mt-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-warning-50 px-3 py-1 text-sm font-medium text-warning-800 ring-1 ring-inset ring-warning-200">
                <Icon icon={FilePlus2} size={14} /> Von dir nachgereicht am {fmt(antrag.resubmittedAt)}
              </span>
            </div>
          )}
        </div>
        {!portal && <div>
          <div className="text-xs font-medium text-muted">Genehmigter Betrag</div>
          <div>{antrag.approvedAmountCents == null ? "Noch nicht eingetragen" : formatCents(antrag.approvedAmountCents)}</div>
        </div>}
        <div className="grid grid-cols-1 gap-2 border-t border-subtle pt-4 text-small text-muted sm:grid-cols-2">
          <div>Eingegangen: {fmt(antrag.createdAt)}</div>
          <div>Letzte Änderung: {fmt(antrag.updatedAt)}</div>
        </div>
      </div>

      {portal && <div className="mt-6"><PortalStatusSection token={token} view={{ ...portal, submittedAt: portal.submittedAt.toISOString(), withdrawn: portal.withdrawn ? { at: portal.withdrawn.at.toISOString(), reason: portal.withdrawn.reason } : null, versions: portal.versions.map((entry) => ({ ...entry, submittedAt: entry.submittedAt.toISOString() })) }} /></div>}

      {/* Hinweis für den Antragsteller (vom Gremium gesetzt) */}
      {antrag.applicantNote && antrag.applicantNote.trim() !== "" && (
        <div className="card mt-6 border-warning-200 bg-warning-50 p-6">
          <h2 className="mb-1 text-sm font-medium text-amber-800">
            Hinweis
          </h2>
          <p className="whitespace-pre-wrap text-sm text-amber-900">
            {antrag.applicantNote}
          </p>
        </div>
      )}

      {/* Dokumente (nur ansehen) */}
      <div className="card mt-6 space-y-3 p-6">
        <h2 className="text-lg font-semibold">Dokumente</h2>
        {documents.length === 0 ? (
          <p className="text-sm text-slate-500">
            Aktuell sind keine Dokumente hinterlegt.
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {documents.map((d) => (
              <li key={d.id}>
                {/* Benannte Slots zeigen ihr Label plus den Dateinamen;
                    nachgereichte Dateien nur den Dateinamen. */}
                <AttachmentLink
                  id={d.id}
                  filename={d.filename}
                  label={d.kind === "other" ? undefined : d.label}
                  mime={d.mime}
                  src={`/api/status/${token}/attachment/${d.id}`}
                  className="text-brand-600 hover:underline"
                />
                {d.kind !== "other" && (
                  <span className="text-muted"> — {d.filename}</span>
                )}
                {d.hasOriginal && <OriginalInvoiceLink href={`/api/status/${token}/attachment/${d.id}?original=1`} className="ml-3" />}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Datei nachreichen (nur hinzufügen, nichts überschreiben/löschen).
          Entfällt, sobald der Antrag archiviert ist. */}
      <div className="card mt-6 space-y-3 p-6">
        <h2 className="text-lg font-semibold">Dateien einreichen</h2>
        {isArchived && (
          <p className="text-sm text-slate-500">
            Dieser Antrag ist abgeschlossen. Es können keine
            weiteren Dateien mehr hinzugefügt werden.
          </p>
        )}
          <PublicGate allowed={antrag.canUploadDocuments} className="space-y-4">
            <p className="text-sm text-slate-500">
              Hier kannst du allgemeine Dateien und Nachträge als PDF hochladen, Rechnungen auch als E-Rechnung (XML). Bitte lade hier keine Quittungen hoch. Nutze dafür den Bereich ‚Quittung einreichen‘, sobald dieser freigeschaltet ist. Bereits hochgeladene Dateien bleiben erhalten und können hier nicht gelöscht werden.
            </p>
            <PublicUploadForm token={token} />
          </PublicGate>
      </div>

      {/* Einreichen — nur wenn die aktuelle Spalte ein Gate aktiviert hat */}
      <PublicGate allowed={canResubmit} className="card mt-6 space-y-4 p-6">
        <h2 className="text-lg font-semibold">Unterlagen nachreichen</h2>
        <p className="text-sm text-slate-500">Lade die nachgeforderten Unterlagen als PDF hoch (Rechnungen auch als E-Rechnung im XML-Format) und reiche sie anschließend ein. Dein Antrag wird dann als nachgereicht markiert.</p>
        <PublicUploadForm token={token} purpose="resubmission" />
        <PublicSubmitForm token={token} purpose="resubmission" label="Nachreichung einreichen" />
      </PublicGate>
      <PublicGate allowed={canReceipt} className="card mt-6 space-y-4 border-brand-100 p-6">
          <h2 className="text-lg font-semibold">
            Quittung einreichen
          </h2>
          <p className="text-sm text-slate-500">
            Lade hier die Quittung(en) als PDF hoch, Rechnungen auch als E-Rechnung (XML), und reiche sie anschließend ein. Dein Antrag geht damit in den nächsten Schritt.
          </p>
          {/* Benennungs-Hinweis nur beim Einreichen von Quittungen. */}
          {(
            <div className="rounded-md border border-brand-200 bg-brand-50 p-3 text-sm text-brand-900">
              <p className="font-semibold">Wichtig für deine Quittungen</p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                <li>
                  <strong>{RECEIPT_TITLE_NOTICE}</strong>
                  {portal?.items.some((item) => item.budgetTitle) ? " Welcher Haushaltstitel zu welcher Kostenposition gehört, siehst du oben in der Tabelle deiner Angaben." : ""}
                </li>
                <li>
                  Jede Quittung muss <strong>vollständig sichtbar</strong> und{" "}
                  <strong>nicht abgeschnitten</strong> sein — der gesamte Beleg
                  inklusive <strong>Kaufdatum</strong> muss auf dem Scan klar
                  erkennbar sein.
                </li>
                <li>
                  Lade <strong>jede Quittung als eigene, einzelne Datei</strong>{" "}
                  hoch — bitte nicht mehrere Quittungen in einem Dokument
                  zusammenfassen.
                </li>
                {receiptItems.length > 0 && <li>
                  Wähle vor dem Hochladen aus, <strong>zu welcher Kostenposition</strong> die Quittung gehört.
                </li>}
                <li>
                  Die Quittungen werden{" "}
                  <strong>automatisch fortlaufend benannt</strong> (Q1, Q2 …) —
                  du musst dich nicht selbst um die Benennung kümmern.
                </li>
              </ul>
            </div>
          )}
          <PublicUploadForm token={token} purpose="receipt" items={receiptItems} />
          <div className="border-t border-slate-100 pt-3">
            <PublicSubmitForm token={token} purpose="receipt" label="Quittung einreichen" />
          </div>
      </PublicGate>

      </PublicUploadScope>
    </main>
  );
}
