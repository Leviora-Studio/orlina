// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { PublicNav } from "@/components/PublicNav";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { db } from "@/lib/db";
import { cards } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { visibleCardNumber } from "@/lib/card-field-projection";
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
    return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="antrag" />
      <div className="mx-auto max-w-lg">
        <div className="card space-y-4 p-6 text-center sm:p-8">
          <h1 className="text-xl font-semibold text-primary">Entwurf nicht gefunden</h1>
          <p className="text-sm text-secondary">{error.message}</p>
          <div className="pt-1">
            <Link className="btn-primary inline-flex" href="/antrag/neu">Neuen Antrag stellen</Link>
          </div>
        </div>
      </div>
    </main>;
  }
  const settings = await getApplicationSettings();
  // Bezugsnummer nur von aktiven Karten und nur bei sichtbarem Kartenfeld „Antragsnummer“.
  const [sourceRow] = state.draft.sourceCardId ? await db.select({ number: cards.number, boardId: cards.boardId }).from(cards).where(and(activeRows.cards, eq(cards.id, state.draft.sourceCardId))) : [];
  const source = sourceRow ? { number: visibleCardNumber(sourceRow.number, await getVisibleFieldKeys(sourceRow.boardId)) } : undefined;
  return <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
    <PublicNav current="antrag" />
    <div className="mb-6">
      <Link href="/" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-primary">
        <Icon icon={ArrowLeft} size={14} />
        Zurück zur Übersicht
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-primary">
          {state.draft.mode === "amendment" ? "Neue Fassung deines Antrags" : state.draft.mode === "replacement" ? "Ersatzantrag stellen" : "Finanzantrag stellen"}
        </h1>
        {source?.number && (
          <Badge tone={state.draft.mode === "replacement" ? "warning" : "brand"}>
            {state.draft.mode === "replacement" ? `Ersetzt ${source.number}` : `Bezug: ${source.number}`}
          </Badge>
        )}
      </div>
    </div>
    <ApplicationWizard token={token}
      initial={{ data: state.data, locationId: state.draft.locationId, revision: state.draft.revision, hash: state.hash, studentCardName: state.draft.studentCardName }}
      locations={state.locations.map((row) => ({ id: row.id, name: row.name, thresholdCents: row.thresholdCents }))}
      declarationText={settings.declarationText} declarationVersion={settings.declarationVersion} privacyUrl={settings.privacyUrl}
      draftLink={`${publicBaseUrl()}/antrag/entwurf/${token}`} expiresAt={state.draft.expiresAt.toISOString()}
      mode={state.draft.mode} sourceNumber={source?.number ?? null} showLinkHint={neu === "1"} />
  </main>;
}
