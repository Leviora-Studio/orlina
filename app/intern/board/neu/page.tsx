// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { asc } from "drizzle-orm";
import { db } from "@/lib/db";
import { boardTemplates } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { CreateBoardForm } from "@/components/CreateBoardForm";

import { PageHeader } from "@/components/ui/PageHeader";

export const metadata = { title: "Neues Board — Orlina" };

export default async function NewBoardPage() {
  await requireUser();
  const templates = await db
    .select({ id: boardTemplates.id, name: boardTemplates.name })
    .from(boardTemplates).where(activeRows.boardTemplates)
    .orderBy(asc(boardTemplates.name));

  return (
    <div className="mx-auto max-w-form">
      <PageHeader
        title="Neues Board erstellen"
        breadcrumbs={[{ label: "Boards", href: "/intern/boards" }, { label: "Neues Board" }]}
        description="Lege Name und Spalten-Vorlage fest. Alles Weitere stellst du danach in den Board-Einstellungen ein."
      />
      <CreateBoardForm templates={templates} />
    </div>
  );
}
