// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { makeFormGuard } from "@/lib/antispam";
import { listPublicFeedbackAreas } from "@/lib/public-feedback-submission";
import { PublicFeedbackForm } from "@/components/PublicFeedbackForm";
import { PublicNav } from "@/components/PublicNav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Feedback geben — Orlina" };

export default async function FeedbackPage() {
  // Nur aktivierte UND vollständig/korrekt geroutete Bereiche (identische
  // Bedingung wie die API und die Einreichungslogik).
  const areas = await listPublicFeedbackAreas();
  const guard = await makeFormGuard();

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="feedback" /><div className="max-w-public">
      <h1 className="text-2xl font-bold text-primary">Feedback geben</h1>
      <p className="mb-8 mt-2 max-w-prose text-base text-secondary">
        Teile dem Gremium deine Anregungen, Kritik oder Ideen mit. Nach dem
        Absenden erhältst du einen Link, über den du den Status verfolgen kannst.
      </p>

      {areas.length === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">
          Aktuell ist keine Feedback-Einreichung möglich.
        </div>
      ) : (
        <div className="card p-5 sm:p-7">
          <PublicFeedbackForm areas={areas} guard={guard} />
        </div>
      )}
    </div></main>
  );
}
