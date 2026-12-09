// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import { requireUser } from "@/lib/auth";
import { CreateInventoryBoardForm } from "@/components/inventory/CreateInventoryBoardForm";

export const metadata = { title: "Neues Inventar — Orlina" };

export default async function NewInventoryBoardPage() {
  await requireUser();
  return (
    <div className="space-y-4">
      <BackLink href="/intern/inventar">Inventar</BackLink>
      <h1 className="text-2xl font-bold text-primary">Neues Inventar erstellen</h1>
      <CreateInventoryBoardForm />
    </div>
  );
}
