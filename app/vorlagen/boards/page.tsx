// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { LIST_ROW, LIST_ROW_ACTIONS } from "@/components/ui/action-row";
import { and as trashAnd } from "drizzle-orm";
import { activeRows } from "@/lib/trash-visibility";
import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { requireTemplateManager } from "@/lib/auth";
import { boardTemplates, boardTemplateStatuses } from "@/lib/db/schema";
import { CreateTemplateForm } from "@/components/admin/CreateTemplateForm";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { SubmitButton } from "@/components/SubmitButton";
import { deleteTemplateAction, duplicateTemplateAction } from "./actions";

export default async function TemplatesPage() {
  await requireTemplateManager();
  const rows = await db
    .select({
      id: boardTemplates.id,
      name: boardTemplates.name,
      description: boardTemplates.description,
      // Zählung über einen JOIN statt einer korrelierten Subquery im
      // SELECT: Drizzle lässt bei einer Abfrage OHNE Join die Tabellen-
      // Qualifizierung der Spalten weg („… where template_id = id"), womit
      // Postgres das unqualifizierte `id` gegen die INNERE Tabelle auflöst —
      // die Zählung ergab dadurch immer 0 oder 1 statt der echten Spaltenzahl.
      columns: sql<number>`count(${boardTemplateStatuses.id})`,
    })
    .from(boardTemplates)
    .leftJoin(
      boardTemplateStatuses,
      trashAnd(activeRows.boardTemplateStatuses, eq(boardTemplateStatuses.templateId, boardTemplates.id)),
    ).where(activeRows.boardTemplates)
    .groupBy(boardTemplates.id)
    .orderBy(asc(boardTemplates.name));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="mb-1 text-lg font-semibold text-primary">Boardvorlagen</h2>
        <p className="text-sm text-slate-500">
          Vorlagen mit Spalten, aus denen beim Erstellen eines Boards gewählt
          wird. Nach dem Anlegen Spalten im Template hinzufügen.
        </p>
      </div>

      <section>
        <h3 className="mb-3 text-sm font-semibold">Neues Template anlegen</h3>
        <CreateTemplateForm />
      </section>

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Boardvorlagen ({rows.length})</h3>
        {rows.length === 0 && (
          <p className="text-sm text-slate-500">Noch keine Boardvorlagen.</p>
        )}
        {rows.map((t) => (
          <div key={t.id} className={LIST_ROW}>
            <div className="min-w-0">
              <Link
                href={`/vorlagen/boards/${t.id}`}
                className="font-medium text-brand-600 hover:underline"
              >
                {t.name}
              </Link>
              <span className="ml-2 text-sm text-slate-500">
                {String(t.columns)} Spalte(n)
              </span>
              {t.description && (
                <p className="text-sm text-slate-500">{t.description}</p>
              )}
            </div>
            <div className={LIST_ROW_ACTIONS}>
              <Link
                href={`/vorlagen/boards/${t.id}`}
                className="btn-secondary"
              >
                Bearbeiten
              </Link>
              <form action={duplicateTemplateAction.bind(null, t.id)}>
                <SubmitButton className="btn-secondary">
                  Duplizieren
                </SubmitButton>
              </form>
              <DeleteConfirm
                action={deleteTemplateAction.bind(null, t.id)} confirmName={t.name}
                compact
                buttonLabel="Löschen"
                buttonClassName="btn-danger"
                title={`Template „${t.name}" löschen`}
                message="Das Template wird gelöscht. Bereits erstellte Boards bleiben unverändert."
              />
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
