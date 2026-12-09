// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/shell/AppShell";

export const metadata = { title: "Finanzen — Orlina" };

export default async function FinanzenLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  return <AppShell user={user}>{children}</AppShell>;
}
