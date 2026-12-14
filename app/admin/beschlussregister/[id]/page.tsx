// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { UsersRound } from "lucide-react";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { groups, resolutionRegisterAccess, users } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { getRegister } from "@/lib/resolutions/access";
import { PageHeader } from "@/components/ui/PageHeader";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/ui/Icon";
import { Select } from "@/components/Select";
import { SubmitButton } from "@/components/SubmitButton";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { AccessAddForm, RegisterGeneralForm, RegisterNumberingForm } from "@/components/resolutions/AdminForms";
import { addGroupAccessAction, addUserAccessAction, deleteRegisterAction, removeAccessAction, updateAccessAction, updateNumberingAction, updateRegisterAction } from "../actions";

export const metadata = { title: "Unterregister — Admin" };

export default async function AdminRegisterPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const register = await getRegister(Number((await params).id));
  if (!register) notFound();
  const [access, allUsers, allGroups] = await Promise.all([
    db.select({ id: resolutionRegisterAccess.id, accessLevel: resolutionRegisterAccess.accessLevel, userId: resolutionRegisterAccess.userId, userName: users.username, displayName: users.name, avatarPath: users.avatarPath, groupName: groups.name })
      .from(resolutionRegisterAccess)
      .leftJoin(users, eq(users.id, resolutionRegisterAccess.userId))
      .leftJoin(groups, and(activeRows.groups, eq(groups.id, resolutionRegisterAccess.groupId)))
      .where(eq(resolutionRegisterAccess.registerId, register.id))
      .orderBy(asc(resolutionRegisterAccess.id)),
    db.select({ id: users.id, username: users.username, name: users.name }).from(users).where(and(eq(users.isActive, true), eq(users.isSystem, false))).orderBy(asc(users.username)),
    db.select({ id: groups.id, name: groups.name }).from(groups).where(activeRows.groups).orderBy(asc(groups.name)),
  ]);
  const visibleAccess = access.filter((row) => row.userId != null || row.groupName != null);
  const numbering = { prefix: register.numberPrefix, separator: register.numberSeparator, padding: register.numberPadding, code: register.numberCode, next: register.numberNext };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={register.name}
        breadcrumbs={[{ label: "Beschlussregister", href: "/admin/beschlussregister" }, { label: register.name }]}
        description="Einstellungen dieses Unterregisters. Nur Admins können sie ändern."
      />
      <div className="space-y-4">
        <CollapsibleSection group="Allgemein" title="Allgemein" defaultOpen>
          <RegisterGeneralForm action={updateRegisterAction.bind(null, register.id, register.revision)} name={register.name} description={register.description} />
        </CollapsibleSection>

        <CollapsibleSection group="Automatik" title="Beschlussnummer" defaultOpen description="Neue Beschlüsse erhalten automatisch die nächste Nummer. Änderungen gelten ab dem nächsten Beschluss; vergebene Nummern bleiben unverändert.">
          <RegisterNumberingForm action={updateNumberingAction.bind(null, register.id, register.revision)} numbering={numbering} />
        </CollapsibleSection>

        <CollapsibleSection group="Zugriff" title="Freigaben" hint={visibleAccess.length} defaultOpen description="Lesend: Beschlüsse dieses Unterregisters intern ansehen, auch nicht öffentliche. Lesend und schreibend: zusätzlich Beschlüsse anlegen, bearbeiten, außer Kraft setzen und löschen. Admins haben immer vollen Zugriff; bei mehreren Freigaben gilt die höchste.">
          <div className="grid gap-4 lg:grid-cols-2">
            <AccessAddForm kind="user" action={addUserAccessAction.bind(null, register.id)} options={allUsers.map((u) => ({ value: String(u.id), label: u.name ? `${u.name} (${u.username})` : u.username }))} />
            <AccessAddForm kind="group" action={addGroupAccessAction.bind(null, register.id)} options={allGroups.map((g) => ({ value: String(g.id), label: g.name }))} />
          </div>
          <div className="mt-4 space-y-2">
            {visibleAccess.length === 0 && <p className="text-sm text-muted">Noch keine Freigaben – nur Admins haben Zugriff.</p>}
            {visibleAccess.map((row) => (
              <div key={row.id} className="flex flex-col gap-3 rounded-lg border border-subtle px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <span className="inline-flex min-w-0 items-center gap-2 break-words text-sm">
                  {row.userId ? <><Avatar username={row.userName ?? "?"} src={row.avatarPath ? `/api/avatar/${row.userId}` : null} size={22} />{row.displayName || row.userName}</> : <><Icon icon={UsersRound} size={14} className="text-muted" />{row.groupName} (Gruppe)</>}
                </span>
                <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0 sm:items-center">
                  <form action={updateAccessAction.bind(null, register.id, row.id)} className="contents">
                    <div className="col-span-2 min-w-0 sm:w-56"><Select name="accessLevel" key={`${row.id}-${row.accessLevel}`} ariaLabel={`Zugriff für ${row.userName ?? row.groupName ?? "Freigabe"}`} defaultValue={row.accessLevel} options={ACCESS_LEVEL_OPTIONS} /></div>
                    <SubmitButton className="btn-secondary w-full sm:w-auto">Speichern</SubmitButton>
                  </form>
                  <form action={removeAccessAction.bind(null, register.id, row.id)} className="contents"><SubmitButton className="btn-secondary w-full sm:w-auto">Entfernen</SubmitButton></form>
                </div>
              </div>
            ))}
          </div>
        </CollapsibleSection>

        <CollapsibleSection group="Gefahrenzone" title="Unterregister löschen" tone="danger" description="Verschiebt das Unterregister mit allen Beschlüssen und Freigaben für 30 Tage in den Papierkorb. Öffentlich und intern verschwindet es sofort; Admins können es im Papierkorb wiederherstellen.">
          <DeleteConfirm action={deleteRegisterAction.bind(null, register.id)} title="Unterregister löschen" confirmName={register.name} buttonLabel="Unterregister löschen" message="Das Unterregister, seine Beschlüsse und Freigaben werden in den Papierkorb verschoben." />
        </CollapsibleSection>
      </div>
    </div>
  );
}
