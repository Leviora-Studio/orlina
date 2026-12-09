// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isArchiveReader } from "@/lib/archive-access";
import { AppShell } from "@/components/shell/AppShell";

export const metadata = { title: "Archiv — Orlina" };

/** Archive area: only admins and holders of an archive grant (read-only). */
export default async function ArchiveLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!(await isArchiveReader(user))) notFound();
  return <AppShell user={user}>{children}</AppShell>;
}
