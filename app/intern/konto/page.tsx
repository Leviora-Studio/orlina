// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { AutoSettingsLayout } from "@/components/ui/AutoSettingsLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { createHash } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { db } from "@/lib/db";
import { apiTokenBoards, apiTokens } from "@/lib/db/schema";
import { getAccessibleBoards } from "@/lib/authz";
import { Avatar } from "@/components/Avatar";
import { ApiTokens } from "@/components/ApiTokens";
import { ResyncProfileButton } from "@/components/ResyncProfileButton";
import { CertificateSettings } from "@/components/CertificateSettings";
import { SignatureSettings } from "@/components/SignatureSettings";

export const metadata = { title: "Mein Konto — Orlina" };

export default async function KontoPage() {
  const user = await requireUser();
  // Nur ein nicht umkehrbarer Cache-Schlüssel, kein interner Speicherpfad im Client.
  const pathVersion = (value: string | null) => value ? createHash("sha256").update(value).digest("hex").slice(0, 16) : "";
  const avatarSrc = user.avatarPath
    ? `/api/avatar/${user.id}?v=${pathVersion(user.avatarPath)}`
    : null;
  const ssoAccountUrl = `${env.OIDC_ISSUER.replace(/\/$/, "")}/konto`;

  const boardOptions = (await getAccessibleBoards(user)).map((b) => ({
    id: b.id,
    name: b.name,
  }));

  const tokenRows = await db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      prefix: apiTokens.prefix,
      scope: apiTokens.scope,
      restricted: apiTokens.restricted,
      createdAt: apiTokens.createdAt,
      lastUsedAt: apiTokens.lastUsedAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, user.id))
    .orderBy(desc(apiTokens.createdAt));

  // Board-Beschränkungen je Token: nur Namen von Boards, die die Person aktuell
  // sehen darf (entzogene Boards wirken über das Token ohnehin nicht mehr).
  const tokenIds = tokenRows.map((t) => t.id);
  const visibleBoardNames = new Map(boardOptions.map((b) => [b.id, b.name]));
  const restrictionRows = tokenIds.length
    ? await db
        .select({ tokenId: apiTokenBoards.tokenId, boardId: apiTokenBoards.boardId })
        .from(apiTokenBoards)
        .where(inArray(apiTokenBoards.tokenId, tokenIds))
    : [];
  const boardsByToken = new Map<number, string[]>();
  for (const r of restrictionRows) {
    const name = visibleBoardNames.get(r.boardId);
    if (name === undefined) continue;
    const arr = boardsByToken.get(r.tokenId) ?? [];
    arr.push(name);
    boardsByToken.set(r.tokenId, arr);
  }

  const tokens = tokenRows.map((t) => ({
    id: t.id,
    name: t.name,
    prefix: t.prefix,
    scope: t.scope,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt ? t.lastUsedAt.toISOString() : null,
    restricted: t.restricted,
    boards: boardsByToken.get(t.id) ?? [],
  }));
  const baseUrl = env.APP_BASE_URL.replace(/\/$/, "");
  const roleLabel =
    user.role === "admin"
      ? "Admin"
      : user.role === "template_manager"
        ? "Template-Verwalter"
        : "Nutzer";

  return (
    <div className="mx-auto max-w-settings">
      <PageHeader sticky title="Mein Konto" />
      <div className="card mb-6 flex flex-wrap items-center gap-4 p-5">
        <Avatar username={user.name ?? user.username} src={avatarSrc} size={56} className="ring-2 ring-subtle" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold text-primary">{user.name ?? user.username}</p>
          <p className="text-small text-muted">
            Benutzername: {user.username} · Rolle: {roleLabel}
          </p>
          {user.email && (
            <p className="text-small text-muted">E-Mail: {user.email}</p>
          )}
        </div>
      </div>

      <AutoSettingsLayout>
      <section id="bereich-profil" data-settings-section="Profil & Passwort" data-settings-group="Konto" className="card scroll-mt-20 md:scroll-mt-6 p-6">
        <h2 className="mb-1 text-lg font-semibold text-primary">Profil & Passwort</h2>
        <p className="mb-4 text-sm text-slate-500">
          Anzeigename, Profilbild und Passwort werden zentral über dein
          Gremien-Konto verwaltet. Änderungen werden beim nächsten Login
          übernommen.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <a
            href={ssoAccountUrl}
            target="_blank"
            rel="noopener"
            className="btn-secondary max-sm:w-full"
          >
            Gremien-Konto öffnen
          </a>
          <ResyncProfileButton />
        </div>
      </section>

      <div id="bereich-zertifikat" data-settings-section="Signatur-Zertifikat" data-settings-group="Signatur" className="scroll-mt-20 md:scroll-mt-6">
      <CertificateSettings
        cert={
          user.certP12Enc
            ? {
                subject: user.certSubject,
                notAfter: user.certNotAfter
                  ? user.certNotAfter.toISOString()
                  : null,
                uploadedAt: user.certUploadedAt
                  ? user.certUploadedAt.toISOString()
                  : null,
              }
            : null
        }
      />

      </div>

      <div id="bereich-unterschrift" data-settings-section="Unterschriftsbild" data-settings-group="Signatur" className="scroll-mt-20 md:scroll-mt-6">
      <SignatureSettings
        hasSignature={!!user.signaturePath}
        version={pathVersion(user.signaturePath)}
      />
      </div>

      <section id="bereich-verbindungen" data-settings-section="Verbundene Anwendungen" data-settings-group="Zugänge" className="card scroll-mt-20 md:scroll-mt-6 p-6">
        <h2 className="mb-2 text-lg font-semibold text-primary">Verbundene Anwendungen</h2>
        <p className="mb-4 text-sm text-slate-500">Verbinde KI-Anwendungen über MCP und verwalte ihre Rechte und freigegebenen Boards.</p>
        <a className="btn-secondary" href="/intern/konto/verbindungen">Verbindungen verwalten</a>
      </section>
      <div id="bereich-api-tokens" data-settings-section="API-Tokens" data-settings-group="Zugänge" className="scroll-mt-20 md:scroll-mt-6">
      <ApiTokens tokens={tokens} boards={boardOptions} baseUrl={baseUrl} />
      </div>
      </AutoSettingsLayout>
    </div>
  );
}
