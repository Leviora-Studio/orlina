// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { eq } from "drizzle-orm";
import { PublicNav } from "@/components/PublicNav";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { publicBaseUrl } from "@/lib/public-api";
import { draftState } from "@/lib/application-portal/submission";
import { getApplicationSettings } from "@/lib/application-portal/settings";
import { DraftError } from "@/lib/application-portal/drafts";
import { ApplicationWizard } from "@/components/portal/ApplicationWizard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Antragsentwurf — Orlina", referrer: "no-referrer" as const, robots: { index: false, follow: false } };

export default async function DraftPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ neu?: string }> }) {
  const { token } = await params;
  const { neu } = await searchParams;
  let state;
  try { state = await draftState(token); }
  catch (error) {
    if (!(error instanceof DraftError)) throw error;
    return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10"><PublicNav current="antrag" /><div className="max-w-public"><div className="card space-y-3 p-6 text-center"><h1 className="text-xl font-semibold text-primary">Entwurf nicht gefunden</h1><p className="text-sm text-secondary">{error.message}</p><Link className="btn-primary inline-flex" href="/antrag/neu">Neuen Antrag stellen</Link></div></div></main>;
  }
  const settings = await getApplicationSettings();
  const [source] = state.draft.sourceCardId ? await db.select({ number: cards.number }).from(cards).where(eq(cards.id, state.draft.sourceCardId)) : [];
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" />
    <h1 className="mb-6 text-2xl font-bold text-primary">{state.draft.mode === "amendment" ? "Neue Fassung deines Antrags" : "Finanzantrag stellen"}</h1>
    <ApplicationWizard token={token}
      initial={{ data: state.data, locationId: state.draft.locationId, revision: state.draft.revision, hash: state.hash, studentCardName: state.draft.studentCardName }}
      locations={state.locations.map((row) => ({ id: row.id, name: row.name, thresholdCents: row.thresholdCents }))}
      declarationText={settings.declarationText} declarationVersion={settings.declarationVersion} privacyUrl={settings.privacyUrl}
      draftLink={`${publicBaseUrl()}/antrag/entwurf/${token}`} expiresAt={state.draft.expiresAt.toISOString()}
      mode={state.draft.mode} sourceNumber={source?.number ?? null} showLinkHint={neu === "1"} />
  </main>;
}
