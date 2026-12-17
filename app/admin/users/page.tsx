// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { and, count, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/auth";
import { UserRow } from "@/components/admin/UserRow";
import { FilterableList } from "@/components/FilterableList";

export default async function UsersPage() {
  const me = await requireAdmin();
  // Das Systemkonto (Eigentümer der Haushaltsjahre) ist kein Nutzer und wird nicht verwaltet.
  const allUsers = await db.select().from(users).where(eq(users.isSystem, false)).orderBy(users.username);
  const [adminRow] = await db
    .select({ c: count() })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.isActive, true), eq(users.isSystem, false)));
  const adminCount = adminRow?.c ?? 0;

  return (
    <div className="space-y-6">
      <p className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
        Konten werden zentral über das SSO verwaltet. Nutzer erscheinen hier
        automatisch nach ihrem ersten Login. Hier legst du nur Rollen und den
        App-Zugang (aktiv/inaktiv) fest.
      </p>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-primary">Nutzer <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-neutral-150 px-1.5 align-middle text-2xs font-semibold tabular-nums text-secondary">{allUsers.length}</span></h2>
        {allUsers.length === 0 ? (
          <p className="text-sm text-slate-500">
            Noch keine Nutzer — sobald sich jemand per SSO anmeldet, erscheint er
            hier.
          </p>
        ) : (
          <FilterableList
            placeholder="Nutzer suchen…"
            emptyText="Keine passenden Nutzer."
            items={allUsers.map((u) => ({
              key: u.id,
              search: `${u.username} ${u.name ?? ""} ${u.email ?? ""}`,
              element: (
                <UserRow
                  user={{
                    id: u.id,
                    username: u.username,
                    name: u.name,
                    email: u.email,
                    role: u.role,
                    isActive: u.isActive,
                    hasAvatar: !!u.avatarPath,
                  }}
                  meId={me.id}
                  adminCount={adminCount}
                />
              ),
            }))}
          />
        )}
      </section>
    </div>
  );
}
