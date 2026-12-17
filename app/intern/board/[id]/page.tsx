// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { ClosedNotice } from "@/components/ui/ClosedNotice";
import { isFiscalYearArchived } from "@/lib/archive-access";
import { bookedCardIds } from "@/lib/card-final-status";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import Link from "next/link";
import { Archive, ChartColumn, Settings, Trash2, Columns3 } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { and, asc, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationReplacements, cards, boardCardFields, boardStatuses } from "@/lib/db/schema";
import {
  canAccessBoard,
  canConfigureBoardSettings,
  canEditBoard,
  getBoardById,
  getOfficeMoveRules,
  getBoardMemberUsers,
  requireBoardAccess,
} from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { canConfigureInventorySettings, getInventoryBoardById } from "@/lib/inventory";
import { getPriorities } from "@/lib/priorities";
import { getAccounts } from "@/lib/accounts";
import { getAssigneesForCards } from "@/lib/assignees";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { formatCents } from "@/lib/money";
import { KanbanBoard, type KanbanCard } from "@/components/kanban/KanbanBoard";
import { NewCardButton } from "@/components/kanban/NewCardButton";
import { maskHiddenCardFields } from "@/lib/card-field-projection";
import { budgetDisplayForCards } from "@/lib/card-budget-db";

export default async function BoardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const boardId = Number(id);
  const { user, board } = await requireBoardAccess(boardId);
  const canEdit = await canEditBoard(user, board);
  const [archivedCard] = effectiveDoneStatusId(board) == null
    ? await db.select({ id: cards.id }).from(cards).where(trashAnd(activeRows.cards, and(eq(cards.boardId, boardId), isNotNull(cards.archivedAt)))).limit(1)
    : [];
  const showArchive = effectiveDoneStatusId(board) != null || !!archivedCard;
  const officeMoveRules = canEdit ? null : await getOfficeMoveRules(user, board);
  const inventory = board.inventoryBoardId != null ? await getInventoryBoardById(board.inventoryBoardId) : null;
  const manage = board.inventoryBoardId != null
    ? !!inventory && await canConfigureInventorySettings(user, inventory)
    : await canConfigureBoardSettings(user, board);

  const statuses = await db
    .select()
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, boardId)))
    .orderBy(asc(boardStatuses.position));

  const priorities = await getPriorities();
  // Nur Kennung und Name an Client-Komponenten: IBANs und Katalogzuordnungen der Konten bleiben serverseitig.
  const accounts = (await getAccounts()).map(({ id, name }) => ({ id, name }));
  const priorityLabel = new Map(priorities.map((p) => [p.id, p.label]));
  const accountLabel = new Map(accounts.map((a) => [a.id, a.name]));
  const statusLabel = new Map(statuses.map((s) => [s.id, s.name]));

  const cardRows = await db
    .select({
      id: cards.id,
      statusId: cards.statusId,
      title: cards.title,
      number: cards.number,
      requestedAmount: cards.requestedAmount,
      decisionRef: cards.decisionRef,
      applicant: cards.applicant,
      submitterEmail: cards.submitterEmail,
      priorityId: cards.priorityId,
      resubmittedAt: cards.resubmittedAt,
      lockedAt: cards.lockedAt,
      withdrawnAt: cards.withdrawnAt,
      withdrawalReason: cards.withdrawalReason,
      withdrawalSource: cards.withdrawalSource,
      amendedAt: cards.amendedAt,
      amendmentSeenAt: cards.amendmentSeenAt,
      eventDate: cards.eventDate,
      deadline: cards.deadline,
      meeting: cards.meeting,
      budgetTitle: cards.budgetTitle,
      notes: cards.notes,
      instructionDate: cards.instructionDate,
      transferDate: cards.transferDate,
      approvedAmount: cards.approvedAmount,
      actualAmount: cards.actualAmount,
      accountId: cards.accountId,
    })
    .from(cards)
    .where(trashAnd(activeRows.cards, and(eq(cards.boardId, boardId), isNull(cards.archivedAt))))
    .orderBy(asc(cards.position), asc(cards.id));

  // Zugewiesene (mehrere) je Karte in EINER Query nachladen.
  const assigneeMap = await getAssigneesForCards(cardRows.map((r) => r.id));
  const budgetDisplay = await budgetDisplayForCards(cardRows.map((r) => r.id));

  const fieldRows = await db
    .select({ k: boardCardFields.fieldKey })
    .from(boardCardFields)
    .where(
      and(eq(boardCardFields.boardId, boardId), eq(boardCardFields.visible, true)),
    )
    .orderBy(asc(boardCardFields.position));
  const visible = fieldRows.map((r) => r.k);
  const visibleSet = new Set(visible);

  // Ersatz-Begründungen dynamisch aus application_replacements mit live Board-Zugriff und
  // live Sichtbarkeit des Felds „Antragsnummer“ auflösen (keine fremden Nummern im Board-Payload).
  const replacementCardIds = cardRows
    .filter((row) => row.withdrawnAt != null && row.withdrawalSource === "replacement" && row.statusId !== board.withdrawnStatusId)
    .map((row) => row.id);
  const replacementLabelByCardId = new Map<number, string>();
  if (replacementCardIds.length) {
    const repRows = await db
      .select({ oldCardId: applicationReplacements.oldCardId, newBoardId: cards.boardId, newNumber: cards.number })
      .from(applicationReplacements)
      .innerJoin(cards, trashAnd(activeRows.cards, eq(cards.id, applicationReplacements.newCardId)))
      .where(inArray(applicationReplacements.oldCardId, replacementCardIds));
    const boardNumberAllowed = new Map<number, boolean>();
    for (const rep of repRows) {
      if (replacementLabelByCardId.has(rep.oldCardId)) continue;
      let allow = boardNumberAllowed.get(rep.newBoardId);
      if (allow === undefined) {
        const readable = rep.newBoardId === board.id
          ? true
          : await getBoardById(rep.newBoardId).then((target) => !!target && canAccessBoard(user, target));
        allow = readable && (await getVisibleFieldKeys(rep.newBoardId)).has("number");
        boardNumberAllowed.set(rep.newBoardId, allow);
      }
      replacementLabelByCardId.set(
        rep.oldCardId,
        allow && rep.newNumber ? `Ersetzt durch Antrag ${rep.newNumber}` : "Ersetzt durch einen neuen Antrag",
      );
    }
  }

  // hasAvatar nur freigeben, wenn canViewAvatar das Bild erlaubt (kein Existenzorakel).
  const viewableAvatars = visibleSet.has("assignee")
    ? await viewableAvatarIds(
        user,
        [...assigneeMap.values()].flatMap((list) => list.filter((a) => a.hasAvatar).map((a) => a.id)),
      )
    : new Set<number>();

  const kanbanCards: KanbanCard[] = cardRows.map((row) => {
    const r = maskHiddenCardFields(row, visibleSet);
    const assignees = (visibleSet.has("assignee") ? assigneeMap.get(r.id) ?? [] : []).map((a) => ({
      id: a.id,
      name: a.name || a.username,
      hasAvatar: a.hasAvatar && viewableAvatars.has(a.id),
    }));
    // Search text must obey the same visibility rules as displayed fields.
    const searchText = [
      r.title,
      r.number,
      r.applicant,
      r.submitterEmail,
      visibleSet.has("budget_title") ? budgetDisplay.get(r.id)?.budgetTitle ?? r.budgetTitle : null,
      r.notes,
      r.decisionRef,
      r.deadline,
      r.meeting,
      r.instructionDate,
      r.transferDate,
      assignees.map((a) => a.name).join(" "),
      r.priorityId != null ? priorityLabel.get(r.priorityId) : null,
      visibleSet.has("account") ? budgetDisplay.get(r.id)?.accountName ?? (r.accountId != null ? accountLabel.get(r.accountId) : null) : null,
      statusLabel.get(r.statusId),
      r.requestedAmount != null ? formatCents(r.requestedAmount) : null,
      r.approvedAmount != null ? formatCents(r.approvedAmount) : null,
      r.actualAmount != null ? formatCents(r.actualAmount) : null,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return {
      id: r.id,
      statusId: r.statusId,
      title: r.title,
      number: r.number,
      applicant: r.applicant,
      priorityId: r.priorityId,
      resubmitted: r.resubmittedAt != null,
      // Antragsportal: zurückgezogen (rot, bis die Karte in der Zurückgezogen-Spalte liegt) und neue Fassung.
      withdrawn: r.withdrawnAt != null && r.statusId !== board.withdrawnStatusId
        ? (r.withdrawalSource === "replacement"
            ? (replacementLabelByCardId.get(r.id) ?? "Ersetzt durch einen neuen Antrag")
            : (r.withdrawalReason || "ohne Begründung"))
        : null,
      amended: r.amendedAt != null && (r.amendmentSeenAt == null || r.amendmentSeenAt < r.amendedAt),
      pendingLock: board.isApplicationBoard && !r.lockedAt && !!statuses.find(s => s.id === r.statusId)?.isLockColumn,
      deadline: r.deadline,
      meeting: r.meeting,
      assignees,
      fields: {
        submitter_email: r.submitterEmail,
        budget_title: visibleSet.has("budget_title") ? budgetDisplay.get(r.id)?.budgetTitle ?? r.budgetTitle : null,
        account: visibleSet.has("account") ? budgetDisplay.get(r.id)?.accountName ?? (r.accountId != null ? accountLabel.get(r.accountId) ?? null : null) : null,
        requested_amount: r.requestedAmount,
        approved_amount: r.approvedAmount,
        actual_amount: r.actualAmount,
        instruction_date: r.instructionDate,
        transfer_date: r.transferDate,
        decision_ref: r.decisionRef,
        event_date: r.eventDate,
      },
      searchText,
    };
  });

  // Mitgliederverzeichnis nur wie GET /api/board/[id]/users laden; für Nur-Lesende beim
  // Zuständigen-Filter nur bereits auf sichtbaren Karten zugewiesene Personen (keine Aufzählung).
  const canListMembers = manage || (canEdit && (visibleSet.has("assignee") || visibleSet.has("creator")));
  const allMembers = canListMembers
    ? (await getBoardMemberUsers(board)).map(({ id, username, name }) => ({ id, username, name }))
    : null;
  const members = !visibleSet.has("assignee")
    ? []
    : allMembers ?? Array.from(
        new Map(
          kanbanCards.flatMap((c) => c.assignees.map((a) => [a.id, { id: a.id, username: a.name, name: a.name }] as const)),
        ).values(),
      ).sort((a, b) => a.username.localeCompare(b.username));

  const headerLink = "btn-secondary px-3 lg:px-4";
  const boardArchived = await isFiscalYearArchived(board.fiscalYearId);
  // Client-Props für Neuanlage: Kontenauswahl nur bei sichtbarem Kontofeld, gefiltert auf
  // erlaubte Konten des Boards; auf Leih-Systemboards ist keine manuelle Kartenanlage möglich.
  const canCreateCard = canEdit && board.inventoryBoardId == null;
  const allowedAccountIds = canCreateCard && visibleSet.has("account") ? await boardAllowedAccountIds(board) : null;
  const newCardAccounts = !canCreateCard || !visibleSet.has("account")
    ? []
    : allowedAccountIds !== null
      ? accounts.filter((a) => allowedAccountIds.includes(a.id))
      : accounts;
  const newCardDefaultAccountId = visibleSet.has("account") && board.defaultAccountId != null && newCardAccounts.some((a) => a.id === board.defaultAccountId)
    ? board.defaultAccountId
    : null;
  return (
    <div>
      {(board.closedAt || boardArchived) && <div className="mb-4"><ClosedNotice closedAt={board.closedAt} archived={boardArchived} what="Dieses Antragsboard" /></div>}
      <PageHeader
        className="mb-5"
        breadcrumbs={[boardArchived ? { label: "Archiv", href: "/archiv" } : { label: "Boards", href: "/intern/boards" }, { label: board.name }]}
        title={board.name}
        badges={<>
          {board.inventoryBoardId != null && <Badge tone="warning">System-Board · Leihvorgänge</Badge>}
          {board.isApplicationBoard && <Badge>Antragsboard</Badge>}
        </>}
        meta={<>
          {board.description && <span className="max-w-prose truncate" title={board.description}>{board.description}</span>}
          <span>{kanbanCards.length} {kanbanCards.length === 1 ? "Karte" : "Karten"}</span>
          {allMembers && <span>{allMembers.length} {allMembers.length === 1 ? "Mitglied" : "Mitglieder"}</span>}
        </>}
        actions={<>
          {showArchive && (
            <Link href={`/intern/board/${boardId}/archiv`} className={headerLink} aria-label="Archiv" title="Archiv">
              <Icon icon={Archive} />
              <span className="hidden lg:inline">Archiv</span>
            </Link>
          )}
          <Link href={`/intern/board/${boardId}/statistik`} className={headerLink} aria-label="Statistik" title="Statistik">
            <Icon icon={ChartColumn} />
            <span className="hidden lg:inline">Statistik</span>
          </Link>
          <Link href={`/intern/board/${boardId}/papierkorb`} className={headerLink} aria-label="Papierkorb" title="Papierkorb">
            <Icon icon={Trash2} />
            <span className="hidden lg:inline">Papierkorb</span>
          </Link>
          {manage &&
            (board.inventoryBoardId != null ? (
              <Link href={`/intern/inventar/${board.inventoryBoardId}/einstellungen`} className={headerLink} aria-label="Inventar-Einstellungen" title="Inventar-Einstellungen">
                <Icon icon={Settings} />
                <span className="hidden lg:inline">Inventar-Einstellungen</span>
              </Link>
            ) : (
              <Link href={`/intern/board/${boardId}/einstellungen`} className={headerLink} aria-label="Einstellungen" title="Einstellungen">
                <Icon icon={Settings} />
                <span className="hidden lg:inline">Einstellungen</span>
              </Link>
            ))}
          {canCreateCard && <NewCardButton
            boardId={boardId}
            visible={visible}
            priorities={priorities}
            accounts={newCardAccounts}
            defaultAccountId={newCardDefaultAccountId}
            currentUser={{
              id: user.id,
              username: user.username,
              name: user.name,
              hasAvatar: !!user.avatarPath,
            }}
          />}
        </>}
      />

      {statuses.length === 0 ? (
        <div className="card">
          <EmptyState icon={Columns3} title="Noch keine Spalten" description="Dieses Board hat noch keine Spalten. Lege welche in den Einstellungen an." />
        </div>
      ) : (
        <KanbanBoard
          statuses={statuses.map((s) => ({
            id: s.id,
            name: s.name,
            isArchiveTrigger: s.isArchiveTrigger,
            markers: {
              lock: board.isApplicationBoard && s.isLockColumn,
              completed: board.isApplicationBoard && board.completedStatusId === s.id,
              done: effectiveDoneStatusId(board) === s.id,
              receipt: s.isReceiptTrigger,
              receiptTarget: board.receiptToStatusId === s.id,
            },
          }))}
          officeMoveRules={officeMoveRules}
          canEdit={canEdit}
          finalStatusIds={[board.expiredStatusId, board.rejectedStatusId, board.withdrawnStatusId].filter((id): id is number => id != null)}
          bookedCardIds={board.isApplicationBoard ? [...(await bookedCardIds(kanbanCards.map((c) => c.id)))] : []}
          preferenceKey={`orlina:board:${boardId}:user:${user.id}`}
          cards={kanbanCards}
          visible={visible}
          priorities={priorities}
          members={members}
        />
      )}
    </div>
  );
}
