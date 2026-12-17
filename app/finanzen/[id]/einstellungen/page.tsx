// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { AutoSettingsLayout } from "@/components/ui/AutoSettingsLayout";
import { PageHeader } from "@/components/ui/PageHeader";
import { Icon } from "@/components/ui/Icon";
import { UsersRound } from "lucide-react";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  accounts as accountsTable,
  boardStatuses,
  financeBoardSources,
  financeBoardAccess,
  financeBoardAccounts,
  financeBoardExpenseAccounts,
  financePlanItems,
  groups,
  users,
} from "@/lib/db/schema";
import { requireFinanceManage, resolveSourceBoards } from "@/lib/finance";
import { getAccessibleBoards } from "@/lib/authz";
import { getAccounts } from "@/lib/accounts";
import { Select } from "@/components/Select";
import { SubmitButton } from "@/components/SubmitButton";
import { Avatar } from "@/components/Avatar";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { OwnerSettings } from "@/components/ownership/OwnerSettings";
import { RenameFinanceForm } from "@/components/finance/RenameFinanceForm";
import { accessibleCashbooks } from "@/lib/cashbook/access";
import { CashbookLinkForm, SourceAccountForm } from "@/components/finance/CashbookLinkForm";
import { SourceExpiredStatusForm } from "@/components/finance/SourceExpiredStatusForm";
import { CollapsibleSection } from "@/components/board/CollapsibleSection";
import { FinanceAccountYearForm } from "@/components/finance/FinanceAccountYearForm";
import { FinancePlanEditor } from "@/components/finance/FinancePlanEditor";
import {
  addFinanceAccessGroupAction,
  addFinanceAccessUserAction,
  addFinanceAccountAction,
  addFinanceExpenseAccountAction,
  addFinanceSourceAction,
  removeFinanceAccessAction,
  updateFinanceAccessLevelAction,
  removeFinanceAccountAction,
  removeFinanceExpenseAccountAction,
  removeFinanceSourceAction,
} from "../../actions";

export default async function FinanceSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const fbId = Number(id);
  const { user, fb } = await requireFinanceManage(fbId);

  // Nur Kennung und Name an Client-Komponenten (keine IBANs).
  const accounts = (await getAccounts()).map(({ id, name }) => ({ id, name }));
  const sourceAccounts = await db.select().from(financeBoardSources).where(eq(financeBoardSources.financeBoardId,fbId));
  // Betroffene Konten (n:m) dieses Finanzboards.
  const selectedAccounts = await db
    .select({ id: accountsTable.id, name: accountsTable.name })
    .from(financeBoardAccounts)
    .innerJoin(accountsTable, eq(accountsTable.id, financeBoardAccounts.accountId))
    .where(eq(financeBoardAccounts.financeBoardId, fbId))
    .orderBy(accountsTable.name);
  const selectedAccountIds = new Set(selectedAccounts.map((a) => a.id));
  const availableAccounts = accounts.filter((a) => !selectedAccountIds.has(a.id));

  // Optionaler Konten-Override für die Ausgaben-Berechnung (Teilmenge der oberen).
  const expenseAccounts = await db
    .select({ id: accountsTable.id, name: accountsTable.name })
    .from(financeBoardExpenseAccounts)
    .innerJoin(
      accountsTable,
      eq(accountsTable.id, financeBoardExpenseAccounts.accountId),
    )
    .where(eq(financeBoardExpenseAccounts.financeBoardId, fbId))
    .orderBy(accountsTable.name);
  const expenseAccountIds = new Set(expenseAccounts.map((a) => a.id));
  // Auswählbar sind nur betroffene Konten, die noch nicht im Override stehen.
  const availableExpenseAccounts = selectedAccounts.filter(
    (a) => !expenseAccountIds.has(a.id),
  );

  const allGroups = await db.select().from(groups).where(activeRows.groups).orderBy(groups.name);
  const activeUsers = await db
    .select({ id: users.id, username: users.username })
    .from(users)
    .where(eq(users.isActive, true))
    .orderBy(users.username);

  // Quell-Boards: Owner-Live-Zugriff bestimmt, was rot markiert wird.
  const { accessible, inaccessible } = await resolveSourceBoards(fb);
  const sourceStatuses = accessible.length
    ? await db.select({ id: boardStatuses.id, name: boardStatuses.name, boardId: boardStatuses.boardId })
        .from(boardStatuses)
        .where(trashAnd(activeRows.boardStatuses, inArray(boardStatuses.boardId, accessible.map((s) => s.id))))
        .orderBy(asc(boardStatuses.position), asc(boardStatuses.id))
    : [];
  const sourceList = [
    ...accessible.map((s) => ({ ...s, ok: true })),
    ...inaccessible.map((s) => ({ ...s, ok: false, expiredStatusId: null })),
  ];
  const sourceIds = new Set(sourceList.map((s) => s.id));
  const accessibleBoards = (await getAccessibleBoards(user)).filter(
    (b) => !sourceIds.has(b.id) && (!fb.cashbookId || b.isApplicationBoard),
  );

  const access = await db
    .select({
      id: financeBoardAccess.id,
      accessLevel: financeBoardAccess.accessLevel,
      userId: financeBoardAccess.userId,
      username: users.username,
      avatarPath: users.avatarPath,
      groupName: groups.name,
    })
    .from(financeBoardAccess)
    .leftJoin(users, eq(users.id, financeBoardAccess.userId))
    .leftJoin(groups, trashAnd(activeRows.groups, eq(groups.id, financeBoardAccess.groupId)))
    .where(trashAnd(activeRows.financeBoardAccess, eq(financeBoardAccess.financeBoardId, fbId)));
  const viewableAvatars = await viewableAvatarIds(
    user,
    access.filter((a) => a.userId != null && !!a.avatarPath).map((a) => a.userId!),
  );

  const items = await db
    .select()
    .from(financePlanItems)
    .where(trashAnd(activeRows.financePlanItems, eq(financePlanItems.financeBoardId, fbId)))
    .orderBy(asc(financePlanItems.position));

  return (
    <div className="mx-auto max-w-settings">
      <PageHeader sticky
        breadcrumbs={[{ label: "Finanzübersichten", href: "/finanzen" }, { label: fb.name, href: `/finanzen/${fbId}` }, { label: "Einstellungen" }]}
        title="Einstellungen"
        meta={<span>{fb.name}</span>}
      />
      <AutoSettingsLayout>

      {/* Name */}
      <CollapsibleSection group="Allgemein" title="Name">
        <RenameFinanceForm
          id={fbId}
          name={fb.name}
          description={fb.description}
        />
      </CollapsibleSection>

      {!fb.legacySources && (
        <CollapsibleSection group="Quellen" title="Konto und Haushaltsjahr">
          <FinanceAccountYearForm
            accountName={accounts.find((a) => a.id === fb.accountId)?.name ?? "—"}
            year={fb.year!}
            isAdmin={user.role === "admin"}
          />
        </CollapsibleSection>
      )}

      {fb.legacySources && <>
      {/* Betroffene Konten */}
      <CollapsibleSection group="Quellen" title="Betroffene Konten">
        <p className="mb-3 text-sm text-slate-500">
          Nur Karten der Quell-Boards mit einem dieser Konten (und gesetztem
          Haushaltstitel) fließen in die Auswertung ein. Mehrere Konten möglich.
        </p>
        <div className="space-y-2">
          {selectedAccounts.length === 0 && (
            <p className="text-sm text-slate-500">Noch keine Konten gewählt.</p>
          )}
          {selectedAccounts.map((a) => (
            <div
              key={a.id}
              className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
            >
              <span>{a.name}</span>
              <form action={removeFinanceAccountAction.bind(null, fbId, a.id)}>
                <SubmitButton className="btn-secondary btn-sm">
                  Entfernen
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
        {availableAccounts.length > 0 && (
          <form
            action={addFinanceAccountAction.bind(null, fbId)}
            className="mt-3 flex flex-wrap items-end gap-2"
          >
            <Select
              name="accountId"
              className="w-64"
              searchable
              searchPlaceholder="Konto suchen…"
              options={[
                { value: "", label: "— Konto wählen —" },
                ...availableAccounts.map((a) => ({
                  value: String(a.id),
                  label: a.name,
                })),
              ]}
            />
            <SubmitButton className="btn-secondary">Hinzufügen</SubmitButton>
          </form>
        )}
      </CollapsibleSection>

      {/* Konten für Ausgaben-Berechnung (Override) */}
      {selectedAccounts.length > 0 && (
        <CollapsibleSection group="Quellen" title="Konten für Ausgaben-Berechnung">
          <p className="mb-3 text-sm text-slate-500">
            Optional: schränkt die Berechnung von „Live-Ausgaben" und
            „Tatsächlichen Ausgaben" auf eine Teilmenge der betroffenen Konten
            ein. <strong>Leer = alle betroffenen Konten</strong> zählen (wie die
            Antragsübersicht). Die Antragsübersicht bleibt davon unberührt.
          </p>
          <div className="space-y-2">
            {expenseAccounts.length === 0 && (
              <p className="text-sm text-slate-500">
                Keine Einschränkung — alle betroffenen Konten werden berücksichtigt.
              </p>
            )}
            {expenseAccounts.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm"
              >
                <span>{a.name}</span>
                <form
                  action={removeFinanceExpenseAccountAction.bind(null, fbId, a.id)}
                >
                  <SubmitButton className="btn-secondary btn-sm">
                    Entfernen
                  </SubmitButton>
                </form>
              </div>
            ))}
          </div>
          {availableExpenseAccounts.length > 0 && (
            <form
              action={addFinanceExpenseAccountAction.bind(null, fbId)}
              className="mt-3 flex flex-wrap items-end gap-2"
            >
              <Select
                name="accountId"
                className="w-64"
                searchable
                searchPlaceholder="Konto suchen…"
                options={[
                  { value: "", label: "— Konto wählen —" },
                  ...availableExpenseAccounts.map((a) => ({
                    value: String(a.id),
                    label: a.name,
                  })),
                ]}
              />
              <SubmitButton className="btn-secondary">Hinzufügen</SubmitButton>
            </form>
          )}
        </CollapsibleSection>
      )}

      <CollapsibleSection group="Quellen" title="Kassenbuch"><CashbookLinkForm id={fbId} bookId={fb.cashbookId} books={(await accessibleCashbooks(user)).filter(b=>b.permission!=="office").map(b=>({id:b.id,name:b.name}))}/></CollapsibleSection>
      {/* Quell-Boards */}
      <CollapsibleSection group="Quellen" title="Quell-Boards">
        <p className="mb-3 text-sm text-slate-500">
          Optional kann pro Quell-Board eine Spalte für „Verfallen“ gewählt werden.
          Karten in dieser Spalte zählen nicht zu den Live-Ausgaben. Mit verknüpftem
          Kassenbuch entfällt nur ihre Einplanung; bereits gebuchte Zahlungen zählen weiter.
          Sie bleiben in der Antragsübersicht sichtbar; tatsächliche Ausgaben werden unverändert berechnet.
        </p>
        <div className="space-y-2">
          {sourceList.length === 0 && (
            <p className="text-sm text-slate-500">Noch keine Quell-Boards.</p>
          )}
          {sourceList.map((s) => (
            <div
              key={s.id}
              className={`space-y-3 rounded border px-3 py-2 text-sm ${
                s.ok ? "border-slate-200" : "border-red-300 bg-red-50"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className={s.ok ? "" : "text-red-700"}>
                  {s.name}
                  {!s.ok && " — kein Zugriff des Eigentümers (Daten ausgeblendet)"}
                </span>
                <form action={removeFinanceSourceAction.bind(null, fbId, s.id)}>
                  <SubmitButton className="btn-secondary btn-sm">
                    Entfernen
                  </SubmitButton>
                </form>
              </div>
              {s.ok && (<>
                <SourceAccountForm id={fbId} boardId={s.id} accountId={sourceAccounts.find(row=>row.boardId===s.id)?.accountId??null} accounts={accounts}/>
                <SourceExpiredStatusForm
                  financeBoardId={fbId}
                  boardId={s.id}
                  expiredStatusId={s.expiredStatusId}
                  statuses={sourceStatuses.filter((status) => status.boardId === s.id)}
                />
              </>)}
            </div>
          ))}
        </div>
        {accessibleBoards.length > 0 && (
          <form
            action={addFinanceSourceAction.bind(null, fbId)}
            className="mt-3 flex flex-wrap items-end gap-2"
          >
            <Select
              name="boardId"
              className="w-64"
              options={[
                { value: "", label: "— Board wählen —" },
                ...accessibleBoards.map((b) => ({
                  value: String(b.id),
                  label: b.name,
                })),
              ]}
            />
            {fb.cashbookId && <Select portal searchable name="accountId" ariaLabel="Konto des Antragsboards" options={[{value:"",label:"Konto auswählen"},...accounts.map(a=>({value:String(a.id),label:a.name}))]}/>}
            <SubmitButton className="btn-secondary">Hinzufügen</SubmitButton>
          </form>
        )}
      </CollapsibleSection>
      </>}

      {/* Freigaben */}
      <CollapsibleSection group="Zugriff" title="Freigaben">
        <div className="mb-4 space-y-2 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
          <h3 className="font-semibold">Was bedeutet schreibender Zugriff?</h3>
          <p>
            Zusätzlich zum Ansehen und Exportieren dürfen Schreibberechtigte den
            Haushaltsplan bearbeiten: Haushaltstitel und ihre „davon“-Positionen
            anlegen oder löschen sowie Titelnummern, Bezeichnungen und Beträge
            ändern. Diese Änderungen gelten für alle Berechtigten.
          </p>
          <p>
            Name, Einstellungen, Konten, Quellboards, Kassenbuch-Verknüpfung,
            Freigaben und das Löschen des Finanzboards bleiben Eigentümern und
            Admins vorbehalten.
          </p>
          <p>
            Diese Freigabe vergibt keine zusätzlichen Rechte auf Antragsboards
            oder im Kassenbuch. Lesender Zugriff erlaubt ausschließlich das
            Ansehen, Sortieren, Filtern und Exportieren.
          </p>
        </div>
        <p className="mb-3 text-sm text-slate-500">Bei mehreren direkten oder Gruppenfreigaben gelten die höchsten Rechte. Eigentümer und Admins behalten volle Rechte.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <form
            action={addFinanceAccessUserAction.bind(null, fbId)}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <div className="col-span-2 min-w-0 sm:col-span-1">
              <label className="label">Nutzer freigeben</label>
              <Select
                name="userId"
                placeholder="Nutzer…"
                searchable
                searchPlaceholder="Nutzer suchen…"
                options={activeUsers.map((u) => ({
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
            action={addFinanceAccessGroupAction.bind(null, fbId)}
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
                      username={a.username ?? "?"}
                      src={a.avatarPath && viewableAvatars.has(a.userId) ? `/api/avatar/${a.userId}` : null}
                      size={22}
                    />
                    {a.username}
                  </>
                ) : (
                  <><Icon icon={UsersRound} size={14} className="text-muted" /> {a.groupName} (Gruppe)</>
                )}
              </span>
              <form action={updateFinanceAccessLevelAction.bind(null, fbId, a.id)} className="flex flex-wrap items-center gap-2 max-sm:contents">
                <div className="w-full sm:w-56"><Select name="accessLevel" key={`${a.id}-${a.accessLevel}`} ariaLabel={`Zugriff für ${a.username ?? a.groupName ?? "Freigabe"}`} defaultValue={a.accessLevel} options={ACCESS_LEVEL_OPTIONS} /></div>
                <SubmitButton className="btn-secondary max-sm:flex-1">Speichern</SubmitButton>
              </form>
              <form action={removeFinanceAccessAction.bind(null, fbId, a.id)} className="max-sm:flex-1">
                <SubmitButton className="btn-secondary w-full">
                  Entfernen
                </SubmitButton>
              </form>
            </div>
          ))}
        </div>
      </CollapsibleSection>

      {/* Haushaltsplan */}
      <CollapsibleSection group="Allgemein" title="Haushaltsplan" contentClassName="space-y-4">
        <p className="text-sm text-secondary">
          Getrennt nach Einnahmen und Ausgaben. Haben „davon“-Positionen Beträge,
          ist der Ansatz des Haushaltstitels deren Summe; sonst wird er von Hand
          eingetragen. Nur Ausgaben fließen in die Ausgaben-Auswertungen ein.
        </p>

        <FinancePlanEditor fbId={fbId} items={items} />
      </CollapsibleSection>

      {/* Eigentümerschaft */}
      <CollapsibleSection group="Zugriff" title="Eigentümerschaft">
        <div className="mb-4">

          <OwnerSettings kind="finance" id={fbId}/>
        </div>

      </CollapsibleSection>
      </AutoSettingsLayout>
    </div>
  );
}
