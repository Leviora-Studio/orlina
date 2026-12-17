// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { AutoSettingsLayout } from "@/components/ui/AutoSettingsLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { UsersRound } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { BoardEmailSettings } from "@/components/board/BoardEmailSettings";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  boards,
  groups,
  inventoryBoardAccess,
  users,
} from "@/lib/db/schema";
import { canManageInventoryBoard, requireInventorySettingsAccess } from "@/lib/inventory";
import { InventoryManagementSettings } from "@/components/inventory/InventoryManagementSettings";
import { getInventoryManagementPeople } from "@/lib/board-management";
import { LoanBoardEditor } from "@/components/inventory/LoanBoardEditor";
import {
  getInventoryBoardFields,
  INVENTORY_FIELD_KEYS,
  INVENTORY_FIELD_LABELS,
  type InventoryFieldKey,
} from "@/lib/inventory-fields";
import { getInventoryNumbering } from "@/lib/inventory-items";
import { Avatar } from "@/components/Avatar";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { Select } from "@/components/Select";
import { SubmitButton } from "@/components/SubmitButton";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { OwnerSettings } from "@/components/ownership/OwnerSettings";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { InventoryNumberingForm } from "@/components/inventory/InventoryNumberingForm";
import {
  addInventoryAccessGroupAction,
  addInventoryAccessUserAction,
  deleteInventoryBoardConfirmedAction,
  removeInventoryAccessAction,
  updateInventoryAccessLevelAction,
  renameInventoryBoardAction,
  updateInventoryFieldsAction,
} from "./actions";

export const metadata = { title: "Inventar-Einstellungen — Orlina" };

export default async function InventoryBoardSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { user, board } = await requireInventorySettingsAccess(Number(id));
  const fullManagement = await canManageInventoryBoard(user, board);
  const managementPeople = fullManagement ? await getInventoryManagementPeople(board.id) : null;
  const [fields, numbering, access, allUsers, allGroups, loanBoardRow] =
    await Promise.all([
      getInventoryBoardFields(board.id),
      getInventoryNumbering(board.id),
      db
        .select({
          id: inventoryBoardAccess.id,
      accessLevel: inventoryBoardAccess.accessLevel,
          userId: inventoryBoardAccess.userId,
          groupId: inventoryBoardAccess.groupId,
          userName: users.username,
          avatarPath: users.avatarPath,
          groupName: groups.name,
        })
        .from(inventoryBoardAccess)
        .leftJoin(users, eq(users.id, inventoryBoardAccess.userId))
        .leftJoin(groups, trashAnd(activeRows.groups, eq(groups.id, inventoryBoardAccess.groupId)))
        .where(trashAnd(activeRows.inventoryBoardAccess, eq(inventoryBoardAccess.boardId, board.id))),
      db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(eq(users.isActive, true))
        .orderBy(users.username),
      db
        .select({ id: groups.id, name: groups.name })
        .from(groups).where(activeRows.groups)
        .orderBy(groups.name),
      board.loanBoardId
        ? db
            .select({ id: boards.id, name: boards.name })
            .from(boards)
            .where(trashAnd(activeRows.boards, eq(boards.id, board.loanBoardId)))
            .limit(1)
        : Promise.resolve([]),
    ]);
  const visible = new Set(
    fields.filter((f) => f.visible).map((f) => f.fieldKey),
  );
  const viewableAvatars = await viewableAvatarIds(
    user,
    access.filter((a) => a.userId != null && !!a.avatarPath).map((a) => a.userId!),
  );
  const loanBoard = loanBoardRow[0] ?? null;

  return (
    <div className="mx-auto max-w-settings pb-2">
      <PageHeader sticky
        breadcrumbs={[{ label: "Inventar", href: "/intern/inventar" }, { label: board.name, href: `/intern/inventar/${board.id}` }, { label: "Einstellungen" }]}
        title="Inventar-Einstellungen"
        meta={<span>{board.name}</span>}
      />
      <AutoSettingsLayout>
      {!fullManagement && <p className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">Du hast begrenzte Verwaltungsrechte für dieses Inventar. Hier siehst du die dafür freigegebenen Einstellungen.</p>}

      {/* Allgemein */}
      {fullManagement && <CollapsibleSection group="Allgemein" title="Allgemein" defaultOpen>
        <form action={renameInventoryBoardAction} className="space-y-4">
          <input type="hidden" name="boardId" value={board.id} />
          <div>
            <label htmlFor="b-name" className="label">
              Name
            </label>
            <input
              id="b-name"
              name="name"
              className="input"
              required
              defaultValue={board.name}
            />
          </div>
          <div>
            <label htmlFor="b-desc" className="label">
              Beschreibung
            </label>
            <textarea
              id="b-desc"
              name="description"
              className="input"
              rows={2}
              defaultValue={board.description ?? ""}
            />
          </div>
          <button type="submit" className="btn-primary">
            Speichern
          </button>
        </form>
      </CollapsibleSection>}

      {board.loanBoardId != null && <CollapsibleSection group="Integrationen" title="Email-Settings"><BoardEmailSettings boardId={board.loanBoardId} /></CollapsibleSection>}

      {/* Freigaben */}
      <CollapsibleSection group="Zugriff" title="Freigaben">
        <p className="mb-3 text-sm text-muted">
          Lege fest, welche Nutzer und Gruppen dieses Inventar sehen und
          bearbeiten dürfen. Eigentümer und Admins haben immer Zugriff.
        </p>
        <p className="mb-3 text-sm text-muted">Bei mehreren direkten oder Gruppenfreigaben gelten die höchsten Rechte. Eigentümer und Admins behalten volle Rechte.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <form
            action={addInventoryAccessUserAction.bind(null, board.id)}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <label className="label">Nutzer freigeben</label>
              <Select
                name="userId"
                placeholder="Nutzer…"
                searchable
                searchPlaceholder="Nutzer suchen…"
                options={allUsers.map((u) => ({
                  value: String(u.id),
                  label: u.username,
                }))}
              />
            </div>
            <div className="min-w-0">
              <label className="label">Zugriff</label>
              <Select name="accessLevel" ariaLabel="Zugriff für neue Freigabe" defaultValue="read" options={ACCESS_LEVEL_OPTIONS} />
            </div>
            <SubmitButton className="btn-primary">+</SubmitButton>
          </form>

          <form
            action={addInventoryAccessGroupAction.bind(null, board.id)}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <label className="label">Gruppe freigeben</label>
              <Select
                name="groupId"
                placeholder="Gruppe…"
                searchable
                searchPlaceholder="Gruppe suchen…"
                options={allGroups.map((g) => ({
                  value: String(g.id),
                  label: g.name,
                }))}
              />
            </div>
            <div className="min-w-0">
              <label className="label">Zugriff</label>
              <Select name="accessLevel" ariaLabel="Zugriff für neue Freigabe" defaultValue="read" options={ACCESS_LEVEL_OPTIONS} />
            </div>
            <SubmitButton className="btn-primary">+</SubmitButton>
          </form>
        </div>

        <div className="mt-4 space-y-2">
          {access.length === 0 && (
            <p className="text-sm text-muted">
              Noch keine Freigaben (nur Eigentümer & Admins haben Zugriff).
            </p>
          )}
          {access.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center gap-2 rounded-lg border border-subtle px-3.5 py-2.5"
            >
              <span className="inline-flex min-w-0 flex-1 basis-40 items-center gap-2 text-sm">
                {a.userId ? (
                  <>
                    <Avatar
                      username={a.userName ?? "?"}
                      src={a.avatarPath && viewableAvatars.has(a.userId) ? `/api/avatar/${a.userId}` : null}
                      size={22}
                    />
                    {a.userName}
                  </>
                ) : (
                  <><Icon icon={UsersRound} size={14} className="text-muted" /> {a.groupName} (Gruppe)</>
                )}
              </span>
              <form action={updateInventoryAccessLevelAction.bind(null, board.id, a.id)} className="flex flex-wrap items-center gap-2 max-sm:contents">
                <div className="w-full sm:w-56"><Select name="accessLevel" key={`${a.id}-${a.accessLevel}`} ariaLabel={`Zugriff für ${a.userName ?? a.groupName ?? "Freigabe"}`} defaultValue={a.accessLevel} options={ACCESS_LEVEL_OPTIONS} /></div>
                <SubmitButton className="btn-secondary max-sm:flex-1">Speichern</SubmitButton>
              </form>
              <form
                action={removeInventoryAccessAction.bind(null, board.id, a.id)}
               className="max-sm:flex-1">
                <SubmitButton className="btn-secondary w-full">
                  Entfernen
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {/* Felder */}
      <CollapsibleSection group="Struktur" title="Felder">
        <form action={updateInventoryFieldsAction} className="space-y-4">
          <p className="text-sm text-muted">
            Welche Felder bei den Gegenständen erscheinen. Die Bezeichnung ist
            immer sichtbar.
          </p>
          <input type="hidden" name="boardId" value={board.id} />
          <div className="grid gap-2 sm:grid-cols-2">
          {INVENTORY_FIELD_KEYS.map((key) => (
            <label
              key={key}
              className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg border border-subtle px-3 py-2 transition-colors duration-fast hover:bg-surface-hover"
            >
              <input
                type="checkbox"
                name="visible"
                value={key}
                defaultChecked={visible.has(key)}
                className="h-4 w-4 shrink-0 accent-brand-600"
              />
              <span className="text-sm text-primary">
                {INVENTORY_FIELD_LABELS[key as InventoryFieldKey]}
              </span>
            </label>
          ))}
        </div>
          <button type="submit" className="btn-primary">
            Felder speichern
          </button>
        </form>
      </CollapsibleSection>

      {/* Aufgabentracking: Leihvorgänge als Karten auf einem Kanban-Board */}
      {fullManagement && <CollapsibleSection title="Aufgabentracking (Leihvorgänge als Karten)">
        <LoanBoardEditor
          boardId={board.id}
          loanBoard={loanBoard}
          suggestedName={`${board.name} – Leihvorgänge`}
        />
      </CollapsibleSection>}

      {/* Inventarnummer */}
      <CollapsibleSection group="Automatik" title="Automatische Inventarnummer">
        <InventoryNumberingForm
          boardId={board.id}
          config={{
            enabled: numbering?.enabled ?? false,
            prefix: numbering?.prefix ?? "",
            year: numbering?.year ?? "",
            separator: numbering?.separator ?? "_",
            padding: numbering?.padding ?? 0,
            next: numbering?.next ?? 1,
          }}
        />
      </CollapsibleSection>

      {/* Eigentum & Löschen */}
      {fullManagement && <CollapsibleSection group="Zugriff" title="Eigentum & Löschen" className="border-red-200">
        <div className="mb-4">

          <OwnerSettings kind="inventory" id={board.id}/>
        </div>
        <DeleteConfirm
          action={deleteInventoryBoardConfirmedAction.bind(null, board.id)}
          confirmName={board.name}
          buttonLabel="Inventar löschen"
          title={`Inventar „${board.name}" löschen`}
          message="Das Inventar wird inkl. aller Gegenstände, Vorgänge und Dateien unwiderruflich gelöscht."
        />
      </CollapsibleSection>}
      {managementPeople && <CollapsibleSection group="Zugriff" title="Verwaltungsrechte vergeben">
        <InventoryManagementSettings boardId={board.id} {...managementPeople} />
      </CollapsibleSection>}
      </AutoSettingsLayout>
    </div>
  );
}
