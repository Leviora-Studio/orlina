// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { requireAdmin } from "@/lib/auth";
import { AppShell } from "@/components/shell/AppShell";
import { AdminTabs } from "@/components/AdminTabs";

export const metadata = { title: "Admin Panel — Orlina" };

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireAdmin();
  return (
    <AppShell user={user}>
      <div className="mx-auto max-w-wide">
        <h1 className="text-2xl font-bold tracking-tight text-primary">Admin Panel</h1>
        <p className="mt-1 text-sm text-secondary">Nutzer, Ressourcen, öffentliche Formulare und Systemeinstellungen verwalten.</p>
        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-6">
          <AdminTabs />
          <div className="min-w-0">{children}</div>
        </div>
      </div>
    </AppShell>
  );
}
