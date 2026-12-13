// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { FileText } from "lucide-react";
import { asc } from "drizzle-orm";
import { db } from "@/lib/db";
import { formDocuments } from "@/lib/db/schema";
import { makeFormGuard } from "@/lib/antispam";
import { listPublicLocations } from "@/lib/public-application-submission";
import {getApplicationModuleState} from "@/lib/application-form-modules";
import { PublicAntragForm } from "@/components/PublicAntragForm";
import { PublicNav } from "@/components/PublicNav";
import { PortalStart } from "@/components/portal/PortalStart";
import { listPortalLocations } from "@/lib/application-portal/settings";
import { resolutionsPublic } from "@/lib/resolutions/access";
import { resolutionsHref } from "@/lib/resolutions/hosts";

export const dynamic = "force-dynamic";

export default async function Home() {
  // Gemeinsame Quelle mit der öffentlichen API: aktiviert UND vollständig
  // geroutet. Ein Standort ohne gültiges Ziel darf gar nicht erst zur Auswahl
  // stehen — die Einreichung würde ihn ohnehin abweisen.
  const enabled = await listPublicLocations();
  const moduleState=await getApplicationModuleState();
  const docs = await db
    .select({ id: formDocuments.id, filename: formDocuments.filename })
    .from(formDocuments)
    .orderBy(asc(formDocuments.position), asc(formDocuments.id));
  const guard = await makeFormGuard();

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <PublicNav current="antrag" /><div className="max-w-public">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-primary">Antrag einreichen</h1>
      </div>
      <p className="mb-8 mt-2 max-w-prose text-base text-secondary">
        {moduleState.activeModule === "finance"
          ? "Stelle hier deinen Finanzantrag. Du kannst jederzeit unterbrechen und später mit deinem Entwurfslink weitermachen."
          : "Reiche hier deinen Antrag ein. Nach dem Absenden erhältst du einen Link, über den du den Status verfolgen kannst."}
      </p>

      {docs.length > 0 && (
        <div className="card mb-6 p-5">
          <h2 className="mb-3 text-base font-semibold text-primary">Wichtige Dokumente</h2>
          <ul className="space-y-2 text-sm">
            {docs.map((d) => (
              <li key={d.id}>
                <a
                  href={`/api/form-document/${d.id}`}
                  target="_blank"
                  rel="noopener"
                  className="inline-flex items-center gap-2 text-link hover:underline"
                >
                  <Icon icon={FileText} className="text-muted" /> {d.filename}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {moduleState.activeModule === "finance" ? (
        <PortalStart available={(await listPortalLocations()).length > 0} resolutionsHref={(await resolutionsPublic()) ? resolutionsHref() : null} />
      ) : enabled.length === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">
          Aktuell ist keine Antragstellung möglich.
        </div>
      ) : (
        <div className="card p-5 sm:p-7">
          <PublicAntragForm locations={enabled} guard={guard} financeModule={false} />
        </div>
      )}

    </div></main>
  );
}
