// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { requireTemplateManager } from "@/lib/auth";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/ui/PageHeader";
import { VorlagenTabs } from "@/components/VorlagenTabs";

export const metadata = { title: "Vorlagen — Orlina" };

export default async function VorlagenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireTemplateManager();
  return (
    <AppShell user={user}>
      <div className="mx-auto max-w-wide">
        <PageHeader
          title="Vorlagen"
          description="Board-, Finanz- und Sitzungsbereichsvorlagen verwalten."
          tabs={<VorlagenTabs />}
        />
        {children}
      </div>
    </AppShell>
  );
}
