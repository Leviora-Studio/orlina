// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Icon } from "@/components/ui/Icon";
import { UsersRound } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { redirect } from "next/navigation";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  boardAccess,
  boardOfficeRoles,
  boardOfficeStatuses,
  boardArchive,
  boardCardFields,
  boardInstructionForms,
  boardNumbering,
  boardStatuses,
  groups,
  users, boardAccounts } from "@/lib/db/schema";
import { canManageBoard, getBoardMemberUsers, requireBoardSettingsAccess } from "@/lib/authz";
import { BoardManagementSettings } from "@/components/board/BoardManagementSettings";
import { getBoardManagementPeople } from "@/lib/board-management";
import { getAccounts } from "@/lib/accounts";
import { EDITABLE_FIELD_KEYS, LEGACY_FINANCE_FIELD_KEYS, type TriggerKind } from "@/lib/constants";
import { getTriggerAssignmentConfigs } from "@/lib/trigger-assignments";
import { SubmitButton } from "@/components/SubmitButton";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { Select } from "@/components/Select";
import { Avatar } from "@/components/Avatar";
import { LockColumnsForm } from "@/components/board/LockColumnsForm";
import { applicationRoleIssues, receiptsActive } from "@/lib/application-board-roles";
import { RenameBoardForm } from "@/components/board/RenameBoardForm";
import { BoardAccountsForm } from "@/components/board/BoardAccountsForm";
import { yearAccountIds } from "@/lib/fiscal-years";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { PageHeader } from "@/components/ui/PageHeader";
import { SettingsLayout } from "@/components/ui/SettingsLayout";
import { BoardEmailSettings } from "@/components/board/BoardEmailSettings";
import { OfficeRoleForm } from "@/components/board/OfficeRoleForm";
import { StatusList } from "@/components/board/StatusList";
import { getLocationRequiredFieldKeys } from "@/lib/location-board-fields";
import { CardFieldsForm } from "@/components/board/CardFieldsForm";
import { BoardNumberingForm } from "@/components/board/BoardNumberingForm";
import { InstructionFormSettings } from "@/components/board/InstructionFormSettings";
import { SelectSaveForm } from "@/components/SelectSaveForm";
import { ArchiveSettings } from "@/components/board/ArchiveSettings";
import { ArchiveTriggerForm } from "@/components/board/ArchiveTriggerForm";
import { DoneColumnForm } from "@/components/board/DoneColumnForm";
import { TriggerAssignmentForm } from "@/components/board/TriggerAssignmentForm";
import { withAvatarFlag } from "@/lib/avatar";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { OwnerSettings } from "@/components/ownership/OwnerSettings";
import {
  addAccessGroupAction,
  addAccessUserAction,
  addStatusAction,
  deleteBoardConfirmedAction,
  removeAccessAction,
  updateAccessLevelAction,
  setArchiveTriggerAction,
  setTriggerAssignmentAction,
  setResubmitStatusAction,
  setReceiptFromStatusAction,
  setReceiptToStatusAction,
  setDefaultAccountAction,
} from "./actions";

export default async function BoardSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const boardId = Number(id);
  const { user, board } = await requireBoardSettingsAccess(boardId);
  const fullManagement = await canManageBoard(user, board);
  const managementPeople = fullManagement ? await getBoardManagementPeople(boardId) : null;

  // System-Board (Leihvorgänge): keine normalen Board-Einstellungen — die
  // Verwaltung (inkl. Freigaben) läuft über das verknüpfte Inventar.
  if (board.inventoryBoardId != null) {
    redirect(`/intern/inventar/${board.inventoryBoardId}/einstellungen`);
  }

  const statuses = await db
    .select()
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, boardId)))
    .orderBy(asc(boardStatuses.position));
  const roleIssues = applicationRoleIssues(board, statuses);
  const people = (await getBoardMemberUsers(board)).map(({ id, username, name }) => ({ id, username, name }));
  const [officeRole] = await db.select().from(boardOfficeRoles).where(eq(boardOfficeRoles.boardId, boardId));
  const officeStatuses = await db.select().from(boardOfficeStatuses).where(eq(boardOfficeStatuses.boardId, boardId));
  const accounts = await getAccounts();
  // Antragsboards eines Haushaltsjahres wählen nur Konten dieses Jahres.
  const yearAccounts = await yearAccountIds(board);

  const fieldRows = await db
    .select()
    .from(boardCardFields)
    .where(eq(boardCardFields.boardId, boardId))
    .orderBy(asc(boardCardFields.position));
  const requiredFields = await getLocationRequiredFieldKeys(boardId);
  const visibility: Record<string, boolean> = {};
  for (const f of fieldRows) visibility[f.fieldKey] = f.visible;
  // Editierbare Felder in gespeicherter Reihenfolge; fehlende (z.B. neu
  // hinzugekommene) hinten anhängen.
  const stored = fieldRows
    .map((f) => f.fieldKey)
    .filter((k) => EDITABLE_FIELD_KEYS.includes(k as (typeof EDITABLE_FIELD_KEYS)[number]));
  const fieldOrder = [
    ...stored,
    ...EDITABLE_FIELD_KEYS.filter((k) => !stored.includes(k)),
  ].filter(key => board.legacyFinanceFields || !LEGACY_FINANCE_FIELD_KEYS.includes(key as (typeof EDITABLE_FIELD_KEYS)[number]));

  const [numberingRow] = await db
    .select()
    .from(boardNumbering)
    .where(eq(boardNumbering.boardId, boardId))
    .limit(1);
  const numbering = {
    enabled: numberingRow?.enabled ?? false,
    prefix: numberingRow?.prefix ?? "",
    year: numberingRow?.year ?? "",
    code: numberingRow?.code ?? "",
    separator: numberingRow?.separator ?? "_",
    padding: numberingRow?.padding ?? 0,
    next: numberingRow?.next ?? 1,
  };

  const access = await db
    .select({
      id: boardAccess.id,
      accessLevel: boardAccess.accessLevel,
      userId: boardAccess.userId,
      groupId: boardAccess.groupId,
      userName: users.username,
      avatarPath: users.avatarPath,
      groupName: groups.name,
    })
    .from(boardAccess)
    .leftJoin(users, eq(users.id, boardAccess.userId))
    .leftJoin(groups, trashAnd(activeRows.groups, eq(groups.id, boardAccess.groupId)))
    .where(trashAnd(activeRows.boardAccess, eq(boardAccess.boardId, boardId)));

  const allUsers = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(users.username);
  const allGroups = await db
    .select({ id: groups.id, name: groups.name })
    .from(groups).where(activeRows.groups)
    .orderBy(groups.name);

  const archiveTriggerIds = statuses
    .filter((s) => s.isArchiveTrigger)
    .map((s) => s.id);

  const [archiveCfg] = await db
    .select()
    .from(boardArchive)
    .where(eq(boardArchive.boardId, boardId))
    .limit(1);

  const [instructionForm] = fullManagement ? await db
    .select()
    .from(boardInstructionForms)
    .where(eq(boardInstructionForms.boardId, boardId))
    .limit(1) : [];

  const triggerConfigs = await getTriggerAssignmentConfigs(boardId);
  const triggerUserIds = [...new Set([...triggerConfigs.values()].flatMap((c) => c.userIds))];
  const triggerUserRows = triggerUserIds.length
    ? await db
        .select({ id: users.id, username: users.username, name: users.name, avatarPath: users.avatarPath })
        .from(users)
        .where(inArray(users.id, triggerUserIds))
        .orderBy(users.username)
    : [];
  const viewableAvatars = await viewableAvatarIds(user, [
    ...access.filter((a) => a.userId != null && !!a.avatarPath).map((a) => a.userId!),
    ...triggerUserRows.filter((u) => !!u.avatarPath).map((u) => u.id),
  ]);
  const triggerUsers = triggerUserRows.map((u) => withAvatarFlag({ ...u, avatarPath: viewableAvatars.has(u.id) ? u.avatarPath : null }));
  const assignmentForm = (trigger: TriggerKind, when: string) => {
    const cfg = triggerConfigs.get(trigger);
    return (
      <TriggerAssignmentForm
        action={setTriggerAssignmentAction.bind(null, boardId, trigger)}
        boardId={boardId}
        when={when}
        initialClear={cfg?.clearAssignees ?? false}
        initialUsers={triggerUsers.filter((u) => cfg?.userIds.includes(u.id))}
        assigneeVisible={visibility.assignee ?? false}
      />
    );
  };

  const nav = [
    { label: "Allgemein", items: fullManagement ? [{ id: "allgemein", label: "Allgemein" }] : [] },
    { label: "Struktur", items: [
      { id: "spalten", label: "Spalten", hint: statuses.length },
      { id: "kartenfelder", label: "Kartenfelder", hint: Object.values(visibility).filter(Boolean).length },
    ] },
    { label: "Automatik", items: [
      { id: "antragsnummer", label: "Automatische Antragsnummer", hint: numbering.enabled ? "An" : "Aus" },
      ...(board.isApplicationBoard ? [{ id: "sperrspalten", label: "Pflichtspalten", hint: roleIssues.length ? "Fehlt" : "OK" }] : [{ id: "trigger", label: "Trigger-Spalten" }]),
      { id: "standardkonto", label: board.isApplicationBoard ? "Konten" : "Standardkonto" },
    ] },
    { label: "Zugriff", items: [
      { id: "freigaben", label: "Freigaben", hint: access.length },
      ...(fullManagement ? [{ id: "buerokraft", label: "Bürokraft", hint: officeRole?.enabled ? "An" : "Aus" }] : []),
      ...(managementPeople ? [{ id: "verwaltungsrechte", label: "Verwaltungsrechte" }] : []),
      ...(fullManagement ? [{ id: "eigentum", label: board.isApplicationBoard ? "Eigentümerschaft" : "Eigentum & Löschen" }] : []),
    ] },
    { label: "Integrationen", items: [
      { id: "email", label: "Email-Settings" },
      { id: "nextcloud", label: "Nextcloud-Archiv", hint: archiveCfg?.enabled ? "An" : "Aus" },
      ...(fullManagement ? [{ id: "anweisungsformular", label: "Anweisungsformular", hint: instructionForm?.enabled ? "An" : "Aus" }] : []),
    ] },
  ];

  return (
    <div className="mx-auto max-w-settings pb-2">
      <PageHeader sticky
        breadcrumbs={[{ label: "Boards", href: "/intern/boards" }, { label: board.name, href: `/intern/board/${boardId}` }, { label: "Einstellungen" }]}
        title="Board-Einstellungen"
        meta={<span>{board.name}</span>}
      />

      <SettingsLayout nav={nav}>
      {roleIssues.length > 0 && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">Pflichtspalten fehlen: {roleIssues.join(" ")} <a className="font-semibold underline" href="#sperrspalten">Jetzt zuordnen</a></p>}
      {!fullManagement && <p className="rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">Du hast begrenzte Verwaltungsrechte für dieses Board. Hier siehst du die dafür freigegebenen Einstellungen.</p>}

      {fullManagement && <CollapsibleSection id="allgemein" title="Allgemein">
        <RenameBoardForm
          boardId={boardId}
          name={board.name}
          description={board.description}
          isApplicationBoard={board.isApplicationBoard}
        />
      </CollapsibleSection>}

      {board.isApplicationBoard && <CollapsibleSection id="sperrspalten" title="Pflichtspalten">
        <LockColumnsForm boardId={boardId} statuses={statuses} completedStatusId={board.completedStatusId} expiredStatusId={board.expiredStatusId} rejectedStatusId={board.rejectedStatusId} withdrawnStatusId={board.withdrawnStatusId} resubmitStatusId={board.resubmitStatusId} receiptToStatusId={board.receiptToStatusId} receipts={receiptsActive(board)} issues={roleIssues}/>
        <div className="mt-6 space-y-4 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-semibold text-slate-700">Automatische Zuweisungen</h3>
          <div className="space-y-1"><p className="text-sm font-medium text-slate-700">Nach einer Nachreichung</p>{assignmentForm("resubmit", "Wird ausgeführt, sobald ein Antragsteller über den Status-Link eine Nachreichung einreicht.")}</div>
          {receiptsActive(board) && <div className="space-y-1"><p className="text-sm font-medium text-slate-700">Nach dem Einreichen der Quittungen</p>{assignmentForm("receipt", "Wird ausgeführt, sobald die Quittungen abschließend eingereicht sind und die Karte in die Quittungs-Zielspalte verschoben wird.")}</div>}
        </div>
      </CollapsibleSection>}

      <CollapsibleSection id="email" title="Email-Settings"><BoardEmailSettings boardId={boardId} /></CollapsibleSection>

      {fullManagement && <CollapsibleSection id="buerokraft" title="Bürokraft aktivieren">
        <OfficeRoleForm boardId={boardId} people={people} statuses={statuses} initial={{ enabled: officeRole?.enabled ?? false, userId: officeRole?.userId ?? null,
          sourceStatusIds: officeStatuses.filter(row => row.direction === "source").map(row => row.statusId),
          targetStatusIds: officeStatuses.filter(row => row.direction === "target").map(row => row.statusId) }} />
      </CollapsibleSection>}

      <CollapsibleSection id="freigaben" title="Freigaben">
        <p className="mb-3 text-sm text-slate-500">
          Lege fest, welche Nutzer und Gruppen dieses Board lesen oder lesen und bearbeiten dürfen. Eigentümer und Admins haben immer Zugriff.
        </p>
        <p className="mb-3 text-sm text-slate-500">Bei mehreren direkten oder Gruppenfreigaben gelten die höchsten Rechte. Eigentümer und Admins behalten volle Rechte.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <form
            action={addAccessUserAction.bind(null, boardId)}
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
            action={addAccessGroupAction.bind(null, boardId)}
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
            <p className="text-sm text-slate-500">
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
              <form action={updateAccessLevelAction.bind(null, boardId, a.id)} className="flex flex-wrap items-center gap-2 max-sm:contents">
                <div className="w-full sm:w-56"><Select name="accessLevel" key={`${a.id}-${a.accessLevel}`} ariaLabel={`Zugriff für ${a.userName ?? a.groupName ?? "Freigabe"}`} defaultValue={a.accessLevel} options={ACCESS_LEVEL_OPTIONS} /></div>
                <SubmitButton className="btn-secondary max-sm:flex-1">Speichern</SubmitButton>
              </form>
              <form action={removeAccessAction.bind(null, boardId, a.id)} className="max-sm:flex-1">
                <SubmitButton className="btn-secondary w-full">
                  Entfernen
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      <CollapsibleSection id="spalten" title="Spalten">
        <p className="mb-2 text-xs text-slate-500">
          Spalten anlegen, umbenennen, löschen und am Griff sortieren.
          {board.isApplicationBoard ? " Welche Spalte welche Aufgabe hat, legst du unter „Pflichtspalten“ fest." : " Trigger-Funktionen einzelner Spalten findest du unter „Trigger-Spalten“."}
        </p>
        <StatusList
          boardId={boardId}
          statuses={statuses.map((s) => ({
            id: s.id,
            name: s.name,
            isArchiveTrigger: s.isArchiveTrigger,
          }))}
        />
        <form
          action={addStatusAction.bind(null, boardId)}
          className="mt-3 flex items-end gap-2"
        >
          <div className="flex-1">
            <label className="label">Neue Spalte</label>
            <input name="name" className="input" placeholder="Spaltenname" />
          </div>
          <SubmitButton className="btn-primary">Hinzufügen</SubmitButton>
        </form>
      </CollapsibleSection>

      <CollapsibleSection id="kartenfelder" title="Kartenfelder">
        <p className="mb-3 text-sm text-slate-500">
          Lege fest, welche Felder auf den Karten dieses Boards sichtbar sind und
          in welcher Reihenfolge.
        </p>
        <CardFieldsForm
          boardId={boardId}
          visibility={visibility}
          fieldOrder={fieldOrder}
          requiredFields={requiredFields}
          fixedAttachmentFields={board.attachmentFields??[...fieldRows.filter(row=>row.visible&&["finance_request","student_card","annex_a","annex_b"].includes(row.fieldKey)).map(row=>row.fieldKey),"receipts"]}
        />
      </CollapsibleSection>

      <CollapsibleSection id="antragsnummer" title="Automatische Antragsnummer">
        <BoardNumberingForm boardId={boardId} config={numbering} />
      </CollapsibleSection>

      {fullManagement && <CollapsibleSection id="anweisungsformular" title="Anweisung Formular">
        <InstructionFormSettings
          boardId={boardId}
          config={{
            enabled: instructionForm?.enabled ?? false,
            filename: instructionForm?.filename ?? null,
            size: instructionForm?.size ?? null,
          }}
        />
      </CollapsibleSection>}

      {!board.isApplicationBoard && <CollapsibleSection id="trigger" title="Trigger-Spalten">
        <p className="mb-4 text-sm text-slate-500">
          Diese Spalten lösen beim Erreichen automatische Aktionen aus oder
          schalten Funktionen frei. Ohne Auswahl ist die jeweilige Funktion
          deaktiviert.
        </p>

        {/* Nachreichung */}
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-700">
            Nachreichung (öffentlicher Status-Link)
          </h3>
          <p className="text-xs text-slate-500">
            Ab dieser Spalte können Antragsteller über den Status-Link Dateien
            nachreichen. Die Karte bleibt in der Spalte und wird farblich
            markiert.
          </p>
          <SelectSaveForm
            action={setResubmitStatusAction.bind(null, boardId)}
            name="statusId"
            label="Spalte, ab der nachgereicht werden kann"
            submitLabel="Setzen"
            initial={board.resubmitStatusId ? String(board.resubmitStatusId) : ""}
            options={[
              { value: "", label: "— deaktiviert —" },
              ...statuses.map((s) => ({ value: String(s.id), label: s.name })),
            ]}
          />
          {assignmentForm("resubmit", "Wird ausgeführt, sobald ein Antragsteller über den Status-Link eine Nachreichung einreicht.")}
        </div>

        {/* Rückmeldung → Karte automatisch weiterschieben (früher „Quittung") */}
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-semibold text-slate-700">
            Rückmeldung (öffentlicher Status-Link) → Karte weiterschieben
          </h3>
          <p className="text-xs text-slate-500">
            In jeder ausgewählten Quellspalte können Quittungen über den Status-Link
            eingereicht werden. Erst das abschließende Einreichen verschiebt die Karte
            in die Zielspalte. Archiv-Trigger haben Vorrang und sperren das Einreichen.
          </p>
          <ArchiveTriggerForm
            action={setReceiptFromStatusAction.bind(null, boardId)}
            statuses={statuses}
            initial={statuses.filter((s) => s.isReceiptTrigger).map((s) => s.id)}
          />
          <SelectSaveForm
            action={setReceiptToStatusAction.bind(null, boardId)}
            name="statusId"
            label="Zielspalte (nach dem Einreichen)"
            submitLabel="Setzen"
            initial={
              board.receiptToStatusId ? String(board.receiptToStatusId) : ""
            }
            options={[
              { value: "", label: "— keine —" },
              ...statuses.map((s) => ({ value: String(s.id), label: s.name })),
            ]}
          />
          {assignmentForm("receipt", "Wird ausgeführt, sobald eine Rückmeldung abschließend eingereicht und die Karte in die Zielspalte verschoben wird.")}
        </div>

        {/* Done-Spalte */}
        <div className="mt-4 space-y-1 border-t border-slate-100 pt-4">
          <h3 className="text-sm font-semibold text-slate-700">
            Done-Spalte (Erledigt-Archiv)
          </h3>
          <DoneColumnForm
            boardId={boardId}
            statuses={statuses.map((s) => ({ id: s.id, name: s.name }))}
            config={{
              doneStatusId: board.doneStatusId,
              doneSweepTime: board.doneSweepTime,
            }}
          />
          {assignmentForm("done", "Wird ausgeführt, sobald eine Karte die Done-Spalte erreicht (nicht erst beim täglichen Archivieren).")}
        </div>
      </CollapsibleSection>}

{board.isApplicationBoard ? (
      <CollapsibleSection id="standardkonto" title="Konten">
        <BoardAccountsForm
          boardId={boardId}
          accounts={accounts.filter((a) => !yearAccounts || yearAccounts.includes(a.id)).map((a) => ({ id: a.id, name: a.name }))}
          yearScoped={!!yearAccounts}
          allowedIds={(await db.select({ accountId: boardAccounts.accountId }).from(boardAccounts).where(trashAnd(activeRows.boardAccounts, eq(boardAccounts.boardId, boardId)))).map((row) => row.accountId)}
          defaultAccountId={board.defaultAccountId}
        />
      </CollapsibleSection>
      ) : (
      <CollapsibleSection id="standardkonto" title="Standardkonto">
          <p className="mb-3 text-sm text-slate-500">
            Wird bei neuen Karten dieses Boards automatisch als „Konto"
            vorausgewählt (beim Bearbeiten änderbar).
          </p>
          <SelectSaveForm
            action={setDefaultAccountAction.bind(null, boardId)}
            name="accountId"
            label="Konto"
            submitClassName="btn-primary"
            initial={board.defaultAccountId ? String(board.defaultAccountId) : ""}
            options={[
              { value: "", label: "— kein Standardkonto —" },
              ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
            ]}
          />
        </CollapsibleSection>
      )}

      <CollapsibleSection id="nextcloud" title="Nextcloud-Archiv">
        <div className="mb-4 space-y-1 border-b border-slate-100 pb-4">
          <h3 className="text-sm font-semibold text-slate-700">
            Nextcloud-Trigger-Spalten
          </h3>
          <p className="text-xs text-slate-500">
            Erreicht ein Antrag eine dieser Spalten und ist die Archivierung
            unten aktiv, werden alle Anhänge automatisch hochgeladen. Optional
            lassen sich beliebig viele Spalten festlegen.
          </p>
          <ArchiveTriggerForm
            action={setArchiveTriggerAction.bind(null, boardId)}
            statuses={statuses.map((s) => ({ id: s.id, name: s.name }))}
            initial={archiveTriggerIds}
          />
          {assignmentForm("archive", "Wird ausgeführt, sobald eine Karte eine der Nextcloud-Trigger-Spalten erreicht — auch wenn die Archivierung unten deaktiviert ist.")}
        </div>
        <ArchiveSettings
          boardId={boardId}
          config={{
            enabled: archiveCfg?.enabled ?? false,
            ncUrl: archiveCfg?.ncUrl ?? null,
            ncUsername: archiveCfg?.ncUsername ?? null,
            targetFolder: archiveCfg?.targetFolder ?? null,
            hasPassword: !!archiveCfg?.ncPasswordEnc,
            folderFields: (archiveCfg?.folderFields ?? "number,title")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            folderSeparator: archiveCfg?.folderSeparator ?? " ",
          }}
        />
      </CollapsibleSection>

      {fullManagement && <CollapsibleSection id="eigentum" title={board.isApplicationBoard ? "Eigentümerschaft" : "Eigentum & Löschen"}>
        <div className="mb-4">

          <OwnerSettings kind="board" id={boardId}/>
        </div>
        {!board.isApplicationBoard && <>
        <DeleteConfirm
          action={deleteBoardConfirmedAction.bind(null, boardId)}
          confirmName={board.name}
          buttonLabel="Board löschen"
          title={`Board „${board.name}" löschen`}
          message="Das Board wird inkl. aller Anträge, Karten und Anhänge unwiderruflich gelöscht."
        />
        </>}
      </CollapsibleSection>}

      {managementPeople && <CollapsibleSection id="verwaltungsrechte" title="Verwaltungsrechte vergeben">
        <BoardManagementSettings boardId={boardId} {...managementPeople} />
      </CollapsibleSection>}
      </SettingsLayout>
    </div>
  );
}
