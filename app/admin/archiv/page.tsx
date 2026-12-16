// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { and, asc, eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeRows } from "@/lib/trash-visibility";
import { groups, users } from "@/lib/db/schema";
import { archiveGrants } from "@/lib/fiscal-years";
import { ConfirmButton } from "@/components/ConfirmButton";
import { GrantArchiveForm } from "@/components/admin/years/YearForms";
import { revokeArchiveAction } from "@/app/admin/jahre/actions";

export default async function AdminArchiveAccessPage() {
  await requireAdmin();
  const grants = await archiveGrants();
  const people = await db.select({ id: users.id, name: users.name, username: users.username }).from(users).where(and(eq(users.isActive, true), eq(users.isSystem, false))).orderBy(asc(users.username));
  const groupRows = await db.select({ id: groups.id, name: groups.name }).from(groups).where(activeRows.groups).orderBy(asc(groups.name));
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-primary">Archiv-Freigaben</h2>
        <p className="mt-1 max-w-3xl text-sm text-secondary">
          Das Archiv gehört dem System und hat keinen Eigentümer. Freigaben gelten lesend für das gesamte Archiv mit
          allen archivierten Haushaltsjahren; schreibende Freigaben gibt es nicht. Admins sehen das Archiv immer.
          Archivierte Inhalte sind gesperrt und können nicht gelöscht werden.
        </p>
      </div>
      <section className="card space-y-4 p-5">
        <h3 className="text-base font-semibold text-primary">Lesende Freigabe erteilen</h3>
        <GrantArchiveForm
          users={people.filter((p) => !grants.some((g) => g.userId === p.id)).map((p) => ({ id: p.id, name: p.name || p.username }))}
          groups={groupRows.filter((g) => !grants.some((grant) => grant.groupId === g.id))}
        />
      </section>
      <section className="card p-5">
        <h3 className="mb-3 text-base font-semibold text-primary">Bestehende Freigaben ({grants.length})</h3>
        {grants.length === 0 ? <p className="text-sm text-slate-500">Bisher sehen nur Admins das Archiv.</p> : (
          <ul className="divide-y divide-subtle text-sm">
            {grants.map((grant) => (
              <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span><span className="font-medium text-primary">{grant.groupId ? grant.groupName : grant.userName || grant.username}</span> <span className="text-muted">· {grant.groupId ? "Gruppe" : "Person"} · Lesend</span></span>
                <ConfirmButton action={revokeArchiveAction.bind(null, grant.id)} label="Entfernen" className="btn-secondary btn-sm" title="Archiv-Freigabe entfernen" message="Die Person bzw. Gruppe sieht das Archiv danach nicht mehr." confirmLabel="Entfernen" />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
