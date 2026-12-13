// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { publicBaseUrl } from "@/lib/public-api";
import { formatDateTime } from "@/lib/dates";
import { getFeedbackByToken } from "@/lib/public-feedback-submission";
import { LiveRefresh } from "@/components/LiveRefresh";
import { ScrollToTop } from "@/components/ScrollToTop";
import { StatusLinkBox } from "@/components/StatusLinkBox";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Status deines Feedbacks — Orlina",
  // Tokengebundene Seite: Landet der geheime Link doch einmal öffentlich,
  // sollen Suchmaschinen ihn wenigstens nicht indexieren.
  robots: { index: false, follow: false },
};

/**
 * Öffentliche Statusseite eines Feedbacks.
 *
 * Zeigt bewusst NUR: Bereich, Name, Originaltext, aktuellen Board-Status,
 * Zeitstempel und den öffentlichen Hinweis des Gremiums. Nicht: Karten-ID,
 * Board, Spalten-ID, Kommentare, Aktivitätsverlauf, Anhänge oder Nextcloud.
 *
 * Bereich, Name und Text stammen aus dem Snapshot in `feedback_submissions` —
 * spätere interne Änderungen an `cards.applicant`/`cards.notes` verändern die
 * hier gezeigte Originaleinreichung also nicht.
 */
export default async function FeedbackStatusPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const fb = await getFeedbackByToken(token);
  // Kein Feedback zu diesem Token (oder ein Antrags-Token) → 404.
  if (!fb) notFound();

  const link = `${publicBaseUrl()}/feedback/status/${token}`;

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10"><div className="max-w-public">
      {/* Live-Updates über die bestehende Karten-SSE-Infrastruktur. */}
      <LiveRefresh src={`/api/status/${token}/stream`} />
      <ScrollToTop />

      <StatusLinkBox
        link={link}
        pdfHref={`/feedback/status/${token}/pdf`}
        subject="dein Feedback"
      />

      <h1 className="mt-8 text-2xl font-bold text-primary">Status deines Feedbacks</h1>

      <div className="card mt-6 space-y-4 p-6">
        {fb.number && (
          <div>
            <div className="text-xs font-medium text-muted">
              Nummer
            </div>
            <div className="text-lg font-semibold text-brand-700">
              {fb.number}
            </div>
          </div>
        )}
        <div>
          <div className="text-xs font-medium text-muted">
            Bereich
          </div>
          <div className="text-lg">{fb.areaName}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-muted">
            Einreicher
          </div>
          <div>{fb.submitterName}</div>
        </div>
        <div>
          <div className="text-xs font-medium text-muted">
            Aktueller Status
          </div>
          <div className="mt-1 inline-flex h-8 items-center gap-2 rounded-full bg-brand-50 px-3.5 text-sm font-semibold text-brand-800 ring-1 ring-inset ring-brand-200"><span className="h-2 w-2 rounded-full bg-brand-600" aria-hidden />
            {fb.statusName ?? "—"}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 border-t border-subtle pt-4 text-small text-muted sm:grid-cols-2">
          <div>Eingegangen: {formatDateTime(fb.createdAt, "long")}</div>
          <div>Letzte Änderung: {formatDateTime(fb.updatedAt, "long")}</div>
        </div>
      </div>

      {/* Öffentlicher Hinweis des Gremiums (bewusst öffentlich — im Gegensatz
          zu den internen Notizen). */}
      {fb.applicantNote && fb.applicantNote.trim() !== "" && (
        <div className="card mt-6 border-warning-200 bg-warning-50 p-6">
          <h2 className="mb-1 text-sm font-medium text-amber-800">
            Hinweis
          </h2>
          <p className="whitespace-pre-wrap text-sm text-amber-900">
            {fb.applicantNote}
          </p>
        </div>
      )}

      <div className="card mt-6 space-y-2 p-6">
        <h2 className="text-lg font-semibold">Dein Feedback</h2>
        {/* whitespace-pre-wrap erhält Absätze; React escapt den Text — es wird
            bewusst KEIN HTML aus der Einreichung gerendert. */}
        <p className="whitespace-pre-wrap break-words text-sm text-slate-700">
          {fb.feedbackText}
        </p>
      </div>
    </div></main>
  );
}
