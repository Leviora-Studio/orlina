// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { ClosedNotice } from "@/components/ui/ClosedNotice";
import { isAccountYearArchived, isArchiveReader, isFiscalYearArchived } from "@/lib/archive-access";
import { cashbookPermission } from "@/lib/cashbook/access";
import { MeetingLinkSelect } from "@/components/meetings/MeetingLinkSelect";
import { meetingOptions, cardMeetingInfo } from "@/lib/meetings/card-links";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { postedCardBookings } from "@/lib/cashbook/projection";
import { formatCents } from "@/lib/money";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  cards,
  cardBudgetPlans,
  cashbooks,
  attachments,
  attachmentFolders,
  boardCardFields,
  boardInstructionForms,
  boardStatuses,
  cardComments,
  cardActivity,
  inventoryLoans,
  locations,
  users } from "@/lib/db/schema";
import { officeCanMove } from "@/lib/board-move-policy";
import { requireUser } from "@/lib/auth";
import { getOfficeMoveRules, canEditBoard, canAccessBoard, canManageBoard, getBoardById } from "@/lib/authz";
import { getPriorities } from "@/lib/priorities";
import { getAccountBudgetCatalogs } from "@/lib/budget-title-catalog";
import { cardPlanYear } from "@/lib/finance-accounts";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { getAccounts } from "@/lib/accounts";
import { getCardAssignees } from "@/lib/assignees";
import { viewableAvatarIds } from "@/lib/avatar-visibility";
import { centsToInput } from "@/lib/money";
import { formatDateTime } from "@/lib/dates";
import { CardLockControls } from "@/components/antrag/CardLockControls";
import { ReceiptSection } from "@/components/antrag/ReceiptSection";
import { CardActivity } from "@/components/antrag/CardActivity";
import { cardFileAuditView } from "@/lib/file-audit";
import { BudgetPlanEditor } from "@/components/antrag/BudgetPlanEditor";
import { CardEditor } from "@/components/antrag/CardEditor";
import { loadBudgetSnapshot } from "@/lib/card-budget-db";
import { internalCardColumns } from "@/lib/db/internal-columns";
import { hiddenFieldActivityTypes, maskHiddenCardFields } from "@/lib/card-field-projection";
import { CommentForm } from "@/components/antrag/CommentForm";
import { StatusSelect } from "@/components/antrag/StatusSelect";
import { AttachmentSlot, WeitereAttachments, AttachmentFolders } from "@/components/antrag/Attachments";
import { CreateInstructionButton } from "@/components/antrag/CreateInstructionButton";
import { Avatar } from "@/components/Avatar";
import { DeleteConfirm } from "@/components/DeleteConfirm";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge, StatusPill } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/Icon";
import { Download, CalendarPlus, MessageSquareText, BookOpenText, FilePlus2, Lock, LockKeyhole } from "lucide-react";
import type { AttachmentKind } from "@/lib/constants";
import { getFeedbackByCardId } from "@/lib/public-feedback-submission";
import { deleteCardAction, deleteCommentAction } from "./actions";
import { hasVisibleAttachmentField, isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { instructionTemplateVersion } from "@/lib/instruction-form";
import { loadReview } from "@/lib/application-portal/review";
import { ApplicationReviewPanel, ApplicationVersions } from "@/components/portal/ApplicationReviewPanel";
import { itemPlanTitles, resolveDavonLabels } from "@/lib/application-portal/item-plan-db";
import { receiptItemMap } from "@/lib/application-portal/receipt-items";
import { History, Undo2 } from "lucide-react";
import { isDbId } from "@/lib/db-id";

function fmt(d: Date) {
  return formatDateTime(d, "medium");
}

export default async function AntragDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const cardId = Number(id);
  const user = await requireUser();
  if (!isDbId(cardId)) notFound();
  let [card] = await db.select(internalCardColumns).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).limit(1);
  if (!card) notFound();
  // Zugriff vor jeder weiteren Abfrage prüfen: sonst verriete die Weiterleitung unten
  // Leihvorgänge und deren IDs auch an Personen ohne Zugriff auf das Board.
  const board = await getBoardById(card.boardId);
  if (!board || !(await canAccessBoard(user, board))) notFound();

  // Leihvorgang-Karte: immer die Leih-Detailansicht öffnen (egal ob man über
  // das Board oder das Inventar navigiert). Deren Guard prüft den Zugriff.
  const [linkedLoan] = await db
    .select({ id: inventoryLoans.id })
    .from(inventoryLoans)
    .where(trashAnd(activeRows.inventoryLoans, eq(inventoryLoans.cardId, cardId)))
    .limit(1);
  if (linkedLoan) redirect(`/intern/inventar/loan/${linkedLoan.id}`);
  const linkedSession = board.isApplicationBoard ? await cardMeetingInfo(user,card.id) : null;
  const canMove = await canEditBoard(user, board);
  const canEdit = canMove && !card.lockedAt;
  const officeMoveRules = canEdit || card.archivedAt != null ? null : await getOfficeMoveRules(user, board);
  const budget = await loadBudgetSnapshot(card.id);
  card = budget.card;

  const [instructionForm] = await db
    .select()
    .from(boardInstructionForms)
    .where(eq(boardInstructionForms.boardId, board.id))
    .limit(1);

  const statuses = await db
    .select()
    .from(boardStatuses)
    .where(trashAnd(activeRows.boardStatuses, eq(boardStatuses.boardId, board.id)))
    .orderBy(asc(boardStatuses.position));

  const visibleRows = await db
    .select()
    .from(boardCardFields)
    .where(and(eq(boardCardFields.boardId, board.id), eq(boardCardFields.visible, true)))
    .orderBy(asc(boardCardFields.position));
  const visible = visibleRows.map((r) => r.fieldKey);
  const visibleSet = new Set(visible);
  if (board.attachmentFields == null || board.attachmentFields.includes("receipts")) visibleSet.add("receipts");
  const priorities = await getPriorities();
  // Nur Kennung und Name an Client-Komponenten: IBANs und Katalogzuordnungen der Konten bleiben serverseitig.
  const allAccounts = (await getAccounts()).map(({ id, name }) => ({ id, name }));
  // Einplanung: null = unbeschränkt, [] = Haushaltsjahr ohne zugewiesene Konten (keine neuen Konten erlaubt).
  const allowedAccountIds = await boardAllowedAccountIds(board);
  const planYear = await cardPlanYear(card.id);

  const atts = await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, eq(attachments.cardId, card.id)));
  const visibleAtts = atts.filter((attachment) =>
    isCardAttachmentVisible(attachment, visibleSet),
  );
  const showAttachmentFolders = hasVisibleAttachmentField(visibleSet);
  const folders = showAttachmentFolders
    ? await db.select({ id: attachmentFolders.id, name: attachmentFolders.name })
        .from(attachmentFolders).where(trashAnd(activeRows.attachmentFolders, eq(attachmentFolders.cardId, card.id))).orderBy(asc(attachmentFolders.name))
    : [];
  const slot = (k: AttachmentKind) => {
    const a = visibleAtts.find((x) => x.kind === k);
    return a ? { id: a.id, filename: a.filename, mime: a.mime, folderId: a.folderId } : null;
  };
  const otherVisible = visibleAtts
    .filter((a) => a.kind === "other" && a.uploadPurpose !== "receipt")
    .map((a) => ({
      id: a.id,
      filename: a.filename,
      mime: a.mime,
      uploadPurpose: a.uploadPurpose,
      folderId: a.folderId,
    }));
  // Hat der eingeloggte Nutzer ein Signatur-Zertifikat? (für den Signieren-Button)
  const hasCert = !!user.certP12Enc;

  // Zugewiesene (mehrere) separat aus card_assignees laden.
  const assignees = await getCardAssignees(card.id);
  // Ersteller-Name
  const userIds = [card.creatorUserId].filter((x): x is number => !!x);
  const userMap = new Map<
    number,
    { username: string; name: string | null; hasAvatar: boolean }
  >();
  if (userIds.length) {
    const rows = await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        avatarPath: users.avatarPath,
      })
      .from(users)
      .where(inArray(users.id, userIds));
    rows.forEach((u) =>
      userMap.set(u.id, {
        username: u.username,
        name: u.name,
        hasAvatar: !!u.avatarPath,
      }),
    );
  }
  const creator = card.creatorUserId
    ? {
        id: card.creatorUserId,
        username: userMap.get(card.creatorUserId)?.username ?? "?",
        name: userMap.get(card.creatorUserId)?.name ?? null,
        hasAvatar: userMap.get(card.creatorUserId)?.hasAvatar ?? false,
      }
    : null;
  const location = card.locationId
    ? (
        await db
          .select()
          .from(locations)
          .where(trashAnd(activeRows.locations, eq(locations.id, card.locationId)))
          .limit(1)
      )[0]
    : null;

  // Öffentliche Status-Links (cards.token) werden intern bewusst nirgends
  // angezeigt oder an Client-Komponenten übergeben: Sonst könnte das Gremium
  // im Namen der antragstellenden Person handeln.
  const feedback = await getFeedbackByCardId(card.id);
  const manage = (await canManageBoard(user, board));
  const rawBookings = await postedCardBookings(card.id);
  const bookingBookIds = [...new Set(rawBookings.map((entry) => entry.cashbookId))];
  const bookingBooks = bookingBookIds.length
    ? new Map((await db.select().from(cashbooks).where(trashAnd(activeRows.cashbooks, inArray(cashbooks.id, bookingBookIds)))).map((book) => [book.id, book]))
    : new Map<number, typeof cashbooks.$inferSelect>();
  const archiveReader = bookingBooks.size ? await isArchiveReader(user) : false;
  const bookAccessCache = new Map<number, { archived: boolean; readable: boolean }>();
  const bookings: (typeof rawBookings[number] & { showBudgetTitle: boolean; showHolder: boolean; showPurpose: boolean })[] = [];
  for (const entry of rawBookings) {
    const book = bookingBooks.get(entry.cashbookId);
    if (!book) continue;
    let info = bookAccessCache.get(book.id);
    if (!info) {
      const bookArchived = await isAccountYearArchived(book.accountId, book.year);
      const readable = (await cashbookPermission(user, book)) != null;
      info = { archived: bookArchived, readable };
      bookAccessCache.set(book.id, info);
    }
    if (info.archived && !archiveReader) continue;
    bookings.push({
      ...entry,
      showBudgetTitle: info.readable || board.isApplicationBoard || visibleSet.has("budget_title"),
      showHolder: info.readable || visibleSet.has("annex_b"),
      showPurpose: info.readable || (visibleSet.has("annex_b") && visibleSet.has("number")),
    });
  }
  const [budgetPlan] = board.isApplicationBoard ? await db.select().from(cardBudgetPlans).where(trashAnd(activeRows.cardBudgetPlans, eq(cardBudgetPlans.cardId, card.id))) : [];
  const plannedAccountIds = new Set((budgetPlan?.allocations ?? []).map((row) => row.accountId));
  // Lesende erhalten nur die in der Einplanung tatsächlich verwendeten Konten; Schreibende
  // zusätzlich genau die über boardAllowedAccountIds zugelassenen Konten (nie global bei leerem Jahr).
  const planAccounts = !canMove
    ? allAccounts.filter((a) => plannedAccountIds.has(a.id))
    : allowedAccountIds !== null
      ? allAccounts.filter((a) => allowedAccountIds.includes(a.id) || plannedAccountIds.has(a.id))
      : allAccounts;
  const cardAccountIds = new Set<number>([
    ...(card.accountId != null ? [card.accountId] : []),
    ...budget.rows.map((row) => row.accountId),
  ]);
  const editorAccounts = !visibleSet.has("account")
    ? []
    : !canEdit
      ? allAccounts.filter((a) => cardAccountIds.has(a.id))
      : allowedAccountIds !== null
        ? allAccounts.filter((a) => allowedAccountIds.includes(a.id) || cardAccountIds.has(a.id))
        : allAccounts;
  const visibleDefaultAccountId = canMove && board.defaultAccountId != null && planAccounts.some((a) => a.id === board.defaultAccountId)
    ? board.defaultAccountId
    : null;

  const comments = await db
    .select({
      id: cardComments.id,
      body: cardComments.body,
      createdAt: cardComments.createdAt,
      userId: cardComments.userId,
      username: users.username,
      avatarPath: users.avatarPath,
    })
    .from(cardComments)
    .leftJoin(users, eq(users.id, cardComments.userId))
    .where(eq(cardComments.cardId, card.id))
    .orderBy(asc(cardComments.createdAt));

  const hiddenActivity = hiddenFieldActivityTypes(visibleSet);
  const rawActivity = await db
    .select({
      id: cardActivity.id,
      type: cardActivity.type,
      detail: cardActivity.detail,
      createdAt: cardActivity.createdAt,
      userId: cardActivity.userId,
      username: users.username,
      avatarPath: users.avatarPath,
    })
    .from(cardActivity)
    .leftJoin(users, eq(users.id, cardActivity.userId))
    .where(
      trashAnd(
        activeRows.cardActivity,
        hiddenActivity.length
          ? and(eq(cardActivity.cardId, card.id), notInArray(cardActivity.type, hiddenActivity))
          : eq(cardActivity.cardId, card.id),
      ),
    )
    .orderBy(desc(cardActivity.createdAt), desc(cardActivity.id));

  // Avatar-Existenzorakel verhindern: hasAvatar/src nur für per canViewAvatar erlaubte Personen.
  const viewableAvatars = await viewableAvatarIds(user, [
    ...(visibleSet.has("assignee") ? assignees.filter((a) => a.hasAvatar).map((a) => a.id) : []),
    ...(visibleSet.has("creator") && creator?.hasAvatar ? [creator.id] : []),
    ...comments.flatMap((c) => (c.userId != null && c.avatarPath ? [c.userId] : [])),
    ...rawActivity.flatMap((a) => (a.userId != null && a.avatarPath ? [a.userId] : [])),
  ]);
  const visibleAssignees = assignees.map((a) => ({ ...a, hasAvatar: a.hasAvatar && viewableAvatars.has(a.id) }));
  const visibleCreator = creator ? { ...creator, hasAvatar: creator.hasAvatar && viewableAvatars.has(creator.id) } : null;
  const activity = rawActivity.map(({ avatarPath, ...event }) => ({
    ...event,
    hasAvatar: !!avatarPath && event.userId != null && viewableAvatars.has(event.userId),
  }));

  const fullReview = board.isApplicationBoard ? await loadReview(user, card) : null;
  // Client-Props nur mit den am Board sichtbaren Bereichen: Anlage B (Zahlungsempfänger, IBAN) nur bei
  // sichtbarem Feld, Ausweisdaten nie, Antrags-PDFs und Bescheid nur mit dem Bereich „Finanzantrag“.
  const financeRequestVisible = isCardAttachmentVisible({ kind: "finance_request" }, visibleSet);
  // Anlage A (Produkt, Links, Vergleichsangebote) nur bei sichtbarem Feld, ebenso Antragsteller,
  // Kontaktadresse und Veranstaltungsdatum (ältere Antragsboards können diese Felder ausblenden).
  const annexAVisible = visibleSet.has("annex_a");
  const review = fullReview && (() => {
    const { studentCard: _studentCard, ...payload } = fullReview.payload;
    return {
      ...fullReview,
      items: annexAVisible ? fullReview.items : fullReview.items.map((item) => item.annex === "A" ? { ...item, productName: null, productUrl: null, offers: [], offerReason: null } : item),
      payload: { ...payload,
        applicant: { name: visibleSet.has("applicant") ? payload.applicant.name : "", email: visibleSet.has("submitter_email") ? payload.applicant.email : "" },
        event: { ...payload.event, date: visibleSet.has("event_date") ? payload.event.date : "" },
        payee: visibleSet.has("annex_b") ? payload.payee : null },
      decision: financeRequestVisible ? fullReview.decision : null,
      versions: fullReview.versions.map((entry) => ({ ...entry, pdf: financeRequestVisible ? entry.pdf : null })),
    };
  })();
  const portalPdfIds = new Set(fullReview?.versions.map((entry) => entry.pdf?.id).filter((id): id is number => id != null) ?? []);
  const amendmentUnseen = !!card.amendedAt && (!card.amendmentSeenAt || card.amendmentSeenAt < card.amendedAt);
  const currentStatus = statuses.find(s => s.id === card.statusId);
  const pendingLock = board.isApplicationBoard && !card.lockedAt && !!currentStatus?.isLockColumn;
  const boardArchived = await isFiscalYearArchived(board.fiscalYearId);
  const hasReceipts = board.attachmentFields == null || board.attachmentFields.includes("receipts");
  // Portal-Anträge planen Haushaltstitel je Position; Kataloge nur bei Schreibzugriff und erlaubten Plankonten.
  const budgetCatalogs = board.isApplicationBoard && canMove && planAccounts.length ? await getAccountBudgetCatalogs(planYear, planAccounts.map((a) => a.id)) : {};
  const receiptLinks = review ? await receiptItemMap(card.id) : new Map<number, number[]>();
  const receiptItemOptions = review ? review.items.map((item, index) => ({ id: item.id, number: index + 1, annex: item.annex, label: item.label, productName: item.productName })) : [];
  const itemTitleLabels = review ? Object.fromEntries([...(await itemPlanTitles(card.id))].map(([itemId, title]) => [itemId, title.label])) : {};
  const davonLabels = board.isApplicationBoard ? await resolveDavonLabels((budgetPlan?.allocations ?? []).map((row) => row.davonId)) : {};
  const editorProps = {
    readOnly: !canEdit,
    submissionLocked: !!review,
    budgetPositions: budget.rows.map((row) => ({ ...row,
      budgetTitle: visible.includes("budget_title") ? row.budgetTitle : null,
      description: visible.includes("budget_title") ? row.description : null,
      accountId: visible.includes("account") ? row.accountId : 0,
      requestedAmount: visible.includes("requested_amount") ? row.requestedAmount : null,
      approvedAmount: visible.includes("approved_amount") ? row.approvedAmount : null,
      actualAmount: visible.includes("actual_amount") ? row.actualAmount : null,
    })),
    budgetRevision: card.budgetRevision,
    budgetMode: card.budgetMode,
    cardId: card.id,
    boardId: board.id,
    visible: board.isApplicationBoard ? visible.filter(key => key !== "meeting") : visible,
    initial: maskHiddenCardFields({
      title: card.title,
      applicant: card.applicant,
      submitterEmail: card.submitterEmail,
      budgetTitle: card.budgetTitle,
      number: card.number,
      deadline: card.deadline,
      meeting: card.meeting,
      eventDate: card.eventDate,
      decisionRef: card.decisionRef,
      instructionDate: card.instructionDate,
      transferDate: card.transferDate,
      requestedAmount: centsToInput(card.requestedAmount),
      approvedAmount: centsToInput(card.approvedAmount),
      actualAmount: centsToInput(card.actualAmount),
      priorityId: card.priorityId,
      accountId: card.accountId,
      notes: card.notes,
      applicantNote: card.applicantNote,
    }, new Set(visible)),
    creator: visible.includes("creator") ? visibleCreator : null,
    assignees: visible.includes("assignee") ? visibleAssignees : [],
    priorities,
    accounts: editorAccounts,
    applicantLabel: feedback ? "Einreicher" : "Antragsteller",
  };
  return (
    <div className="mx-auto max-w-wide">
      {(board.closedAt || boardArchived) && <div className="mb-4"><ClosedNotice closedAt={board.closedAt} archived={boardArchived} what="Das Antragsboard dieser Karte" /></div>}
      <PageHeader
        breadcrumbs={[boardArchived ? { label: "Archiv", href: "/archiv" } : { label: "Boards", href: "/intern/boards" }, { label: board.name, href: `/intern/board/${board.id}` }, { label: card.title }]}
        title={card.title}
        badges={<>
          {currentStatus && <StatusPill tone="brand">{currentStatus.name}</StatusPill>}
          {card.lockedAt && <Badge tone="locked" icon={Lock}>Dauerhaft gesperrt</Badge>}
          {pendingLock && <Badge tone="danger" icon={LockKeyhole}>Sperre ausstehend</Badge>}
          {card.resubmittedAt && <Badge tone="warning" icon={FilePlus2}>Nachgereicht</Badge>}
          {card.withdrawnAt && <Badge tone={card.statusId === board.withdrawnStatusId ? "neutral" : "danger"} icon={Undo2}>Zurückgezogen</Badge>}
          {amendmentUnseen && <Badge tone="brand" icon={History}>Neue Fassung</Badge>}
          {feedback && <Badge icon={MessageSquareText}>Feedback</Badge>}
        </>}
        meta={<>
          {visibleSet.has("number") && card.number && <span className="font-medium tabular-nums text-secondary">{card.number}</span>}
          <span>Erstellt {fmt(card.createdAt)}</span>
          <span>Geändert {fmt(card.updatedAt)}</span>
        </>}
        actions={visibleAtts.length > 0 ? (
          <a
            href={`/api/card/${card.id}/zip`}
            className="btn-secondary"
            title="Alle Dokumente dieses Antrags als ZIP herunterladen"
          >
            <Icon icon={Download} />
            Alle als ZIP
          </a>
        ) : undefined}
      />

      {/* Hauptspalte links mit einheitlichem Rhythmus; rechts kompakte
          Metadaten (Status, Sitzung, Herkunft, Fassungen, Buchungen).
          Mobil: Status/Metadaten oben, danach Hauptinhalt, dann Fassungen/Buchungen. */}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-[auto_1fr] lg:gap-5 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <aside className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-1" aria-label="Kartendetails">
      {!card.lockedAt && <CardLockControls statusId={card.statusId} cardId={card.id} locked={false} pending={board.isApplicationBoard && !!statuses.find(s => s.id === card.statusId)?.isLockColumn} canEdit={canMove} />}
      <section className="card divide-y divide-subtle text-sm">
        <div className="space-y-1.5 p-4">
          <h3 className="text-xs font-medium text-muted">Status</h3>
          {canMove || statuses.some(status => officeCanMove(officeMoveRules, card.statusId, status.id)) ? <StatusSelect
            cardId={card.id}
            statuses={statuses.filter(status => canMove || status.id === card.statusId || officeCanMove(officeMoveRules, card.statusId, status.id)).filter(status => status.id === card.statusId || !bookings.length || (status.id !== board.expiredStatusId && status.id !== board.rejectedStatusId && status.id !== board.withdrawnStatusId)).map((s) => ({ id: s.id, name: s.name }))}
            current={card.statusId}
          /> : <p className="text-sm text-primary">{currentStatus?.name}</p>}
        </div>
        {board.isApplicationBoard && visible.includes("meeting") && <MeetingLinkSelect embedded kind="card" id={card.id} revision={linkedSession!.revision} currentId={linkedSession!.id} currentLabel={linkedSession!.label} options={canMove?await meetingOptions(user):[]} canWrite={canMove} legacyDate={card.meeting}/>}
        {(location || feedback) && (
          <dl className="space-y-3 p-4">
            {location && (
              <div className="space-y-0.5">
                <dt className="text-xs font-medium text-muted">Herkunft</dt>
                <dd className="text-primary">{location.name}</dd>
              </div>
            )}
            {feedback && (
              <>
                <div className="space-y-0.5">
                  <dt className="text-xs font-medium text-muted">Herkunft</dt>
                  <dd className="text-primary">Feedback</dd>
                </div>
                {/* Snapshot-Name: bleibt auch dann korrekt, wenn der Bereich
                    später umbenannt oder gelöscht wurde. */}
                <div className="space-y-0.5">
                  <dt className="text-xs font-medium text-muted">Bereich</dt>
                  <dd className="text-primary">{feedback.areaName}</dd>
                </div>
              </>
            )}
          </dl>
        )}
        {/* Antragsboards planen die Sitzung direkt über die Sitzungsauswahl;
            der Vorschlag ist deshalb nur auf normalen Boards sinnvoll. */}
        {!board.isApplicationBoard && (
          <div className="p-4">
            <a href={`/intern/sitzungen?card=${card.id}`} className="inline-flex items-center gap-2 font-medium text-link hover:underline">
              <Icon icon={CalendarPlus} />
              Für eine Sitzung vorschlagen
            </a>
          </div>
        )}
      </section>

      </aside>

      <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
      {review && <ApplicationReviewPanel
        cardId={card.id} canEdit={canMove} hasCert={hasCert} locked={!!card.lockedAt}
        payload={review.payload} annexAVisible={annexAVisible} items={review.items.map((item) => ({ id: item.id, annex: item.annex, label: item.label, productName: item.productName, productUrl: item.productUrl, offers: item.offers, offerReason: item.offerReason, requestedCents: item.requestedCents, approvedCents: item.approvedCents }))}
        totals={review.totals} version={{ number: review.version.number, submittedAt: review.version.submittedAt.toISOString(), pdfState: review.version.pdfState }}
        decision={review.decision} decisionHidden={!financeRequestVisible} currentDecision={card.applicationDecision}
        withdrawn={card.withdrawnAt ? {
          at: card.withdrawnAt.toISOString(),
          reason: card.withdrawalSource === "replacement"
            ? (review.replacedBy.find((entry) => !!entry?.number)?.number
                ? `Ersetzt durch Antrag ${review.replacedBy.find((entry) => !!entry?.number)!.number}`
                : "Ersetzt durch einen neuen Antrag")
            : card.withdrawalReason,
          source: card.withdrawalSource,
          inColumn: card.statusId === board.withdrawnStatusId,
          statusId: board.withdrawnStatusId,
        } : null}
        amendment={amendmentUnseen && card.amendedAt ? { at: card.amendedAt.toISOString() } : null}
        replacedBy={review.replacedBy.filter((entry): entry is NonNullable<typeof entry> => !!entry)} replaces={review.replaces.filter((entry): entry is NonNullable<typeof entry> => !!entry)}
        plan={{ revision: budgetPlan?.revision ?? 0, allocations: budgetPlan?.allocations ?? [], accounts: planAccounts, catalogs: budgetCatalogs, titleLabels: itemTitleLabels, davonLabels, defaultAccountId: visibleDefaultAccountId, planYear, canPlan: canMove }} />}
      <section className="card p-5">
        <h2 className="mb-3 text-lg font-semibold text-primary">{review ? "Interne Felder" : "Felder"}</h2>
        <fieldset disabled={!canEdit} className="min-w-0">
          <CardEditor {...editorProps} />
        </fieldset>
      </section>

      {board.isApplicationBoard && !review && <BudgetPlanEditor cardId={card.id} initial={budgetPlan?.allocations ?? []} revision={budgetPlan?.revision ?? 0} accounts={planAccounts} budgetCatalogs={budgetCatalogs} davonLabels={davonLabels} defaultAccountId={visibleDefaultAccountId} planYear={planYear} locked={!!card.lockedAt} readOnly={!canMove} />}

      {/* Anhänge */}
      <section className="card space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-primary">Anhänge</h2>
        </div>
        {showAttachmentFolders && <AttachmentFolders canEdit={canEdit} cardId={card.id} folders={folders} />}
        {visible.includes("finance_request") && (
          <AttachmentSlot
            canEdit={canEdit && !review && !(slot("finance_request") && portalPdfIds.has(slot("finance_request")!.id))}
            cardId={card.id}
            kind="finance_request"
            label="Finanzantrag (PDF)"
            accept="application/pdf,.pdf"
            current={slot("finance_request")}
            hasCert={hasCert}
            folders={folders}
          />
        )}
        {visible.includes("student_card") && (
          <AttachmentSlot
            canEdit={canEdit}
            cardId={card.id}
            kind="student_card"
            label="Studierendenausweis (PDF/PNG/JPG)"
            accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
            current={slot("student_card")}
            hasCert={hasCert}
            folders={folders}
          />
        )}
        {visible.includes("annex_a") && (
          <AttachmentSlot
            canEdit={canEdit}
            cardId={card.id}
            kind="annex_a"
            label="Anlage A (PDF)"
            accept="application/pdf,.pdf"
            current={slot("annex_a")}
            hasCert={hasCert}
            folders={folders}
          />
        )}
        {visible.includes("annex_b") && (
          <AttachmentSlot
            canEdit={canEdit}
            cardId={card.id}
            kind="annex_b"
            label="Anlage B (PDF)"
            accept="application/pdf,.pdf"
            current={slot("annex_b")}
            hasCert={hasCert}
            folders={folders}
          />
        )}
        {(visible.includes("other_pdfs") ||
          instructionForm?.enabled ||
          otherVisible.length > 0) && (
          <WeitereAttachments
            canEdit={canEdit}
            cardId={card.id}
            items={otherVisible}
            hasCert={hasCert}
            folders={folders}
            allowUpload={visible.includes("other_pdfs")}
          />
        )}
        {canEdit && instructionForm?.enabled && (
          <div className="flex justify-end border-t border-subtle pt-4">
            <CreateInstructionButton
              cardId={card.id}
              boardId={board.id}
              templateVersion={instructionTemplateVersion(instructionForm)}
              hasCert={hasCert}
            />
          </div>
        )}
      </section>

      {hasReceipts && <ReceiptSection cardId={card.id} canEdit={canEdit} canUpload={canMove} canAssign={canMove && !board.closedAt} itemOptions={receiptItemOptions} items={visibleAtts.filter(a => a.uploadPurpose === "receipt").map(a => ({id:a.id,filename:a.filename,mime:a.mime,itemIds:receiptLinks.get(a.id) ?? []}))} />}

      {/* Kommentare */}
      <section className="card space-y-4 p-5">
        <h2 className="text-lg font-semibold text-primary">Kommentare</h2>
        {canEdit && <CommentForm cardId={card.id} />}
        <div className="space-y-3">
          {comments.length === 0 && (
            <p className="text-sm text-muted">Noch keine Kommentare.</p>
          )}
          {comments.map((c) => (
            <div key={c.id} className="flex gap-3 border-t border-subtle pt-3 first:border-t-0 first:pt-0">
              <Avatar
                username={c.username ?? "?"}
                src={c.userId && c.avatarPath && viewableAvatars.has(c.userId) ? `/api/avatar/${c.userId}` : null}
                size={32}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-semibold text-primary">{c.username ?? "Unbekannt"}</span>
                  <span className="text-xs text-muted">{fmt(c.createdAt)}</span>
                  {canEdit && (manage || c.userId === user.id) && (
                    <div className="ml-auto">
                      <DeleteConfirm
                        action={deleteCommentAction.bind(null, card.id, c.id)}
                        requireWord={false}
                        compact
                        buttonLabel="Löschen"
                        buttonClassName="btn-secondary btn-sm"
                        title="Kommentar löschen"
                        message="Der Kommentar wird dauerhaft entfernt."
                      />
                    </div>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-primary">
                  {c.body}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <CardActivity activity={activity} visibleFields={visibleSet} applicationBoard={board.isApplicationBoard} fileLog={await cardFileAuditView(card.id, visibleSet)} />

      {/* Löschen */}
      {canEdit && <section className="card flex flex-col gap-3 border-danger-200 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-danger-800">Gefahrenzone</h2>
          <p className="mt-0.5 text-small text-muted">Die Karte kommt für 30 Tage in den Board-Papierkorb.</p>
        </div>
        <DeleteConfirm
          action={deleteCardAction.bind(null, card.id)}
          wordInModal
          buttonLabel="Karte löschen"
          buttonClassName="btn-danger-outline"
          title="Karte löschen"
          recycleBinMessage="Die Karte wird mit ihren Inhalten und Anhängen für 30 Tage in den Board-Papierkorb verschoben. Personen mit Schreibzugriff können sie dort wiederherstellen oder nach zusätzlicher Bestätigung endgültig löschen."
        />
      </section>}
      </div>

      <div className="min-w-0 space-y-4 lg:col-start-2 lg:row-start-2">
      {review && <ApplicationVersions versions={review.versions.map((entry) => ({ ...entry, submittedAt: entry.submittedAt.toISOString(), supersededAt: entry.supersededAt?.toISOString() ?? null, pdf: entry.pdf ? { id: entry.pdf.id, filename: entry.pdf.filename } : null }))} />}
      {bookings.length > 0 && (
        <section className="card text-sm">
          <div className="border-b border-subtle px-4 py-3">
            <h2 className="flex items-center gap-2 text-small font-semibold text-primary"><Icon icon={BookOpenText} className="text-muted" />Im Kassenbuch vorhandene Buchungen<span className="ml-auto text-xs font-normal tabular-nums text-muted">{bookings.length}</span></h2>
            <p className="mt-0.5 text-xs text-muted">Zum Öffnen des Vorgangs sind Kassenbuchrechte erforderlich.</p>
          </div>
          <ul className="divide-y divide-subtle">
            {bookings.map(entry => (
              <li key={entry.id}>
                <Link className="block px-4 py-3 transition-colors duration-fast hover:bg-surface-hover" href={`/intern/kassenbuch/vorgang/${entry.id}`}>
                  <span className="flex items-baseline justify-between gap-3">
                    <strong className="min-w-0 truncate font-semibold text-primary">{entry.bookingNumber || "Ohne Buchungsnummer"}</strong>
                    <span className="shrink-0 font-semibold tabular-nums text-primary">{formatCents(entry.data.amount)}</span>
                  </span>
                  {(() => {
                    const details = [
                      entry.showBudgetTitle && entry.data.budgetTitle ? `HT ${entry.data.budgetTitle}` : null,
                      entry.showHolder && entry.data.holder ? entry.data.holder : null,
                      entry.showPurpose && entry.data.purpose ? entry.data.purpose : null,
                    ].filter(Boolean);
                    return details.length > 0 ? <span className="mt-0.5 block truncate text-small text-secondary">{details.join(" · ")}</span> : null;
                  })()}
                  <span className="mt-0.5 block text-xs text-muted">Anweisung {entry.authorizedAt ? fmt(entry.authorizedAt) : "—"} · Buchungstag {entry.bookingDate ? entry.bookingDate.split("-").reverse().join(".") : "offen"}{entry.correctsId ? ` · Korrektur zu #${entry.correctsId}` : ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {card.lockedAt && <CardLockControls statusId={card.statusId} cardId={card.id} locked pending={false} canEdit={canMove} />}
      </div>
      </div>
    </div>
  );
}
