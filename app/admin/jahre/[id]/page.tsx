// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { listTemplateOptions } from "@/lib/board-template-options";
import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { activeRows } from "@/lib/trash-visibility";
import { boardStatuses, boards, cashbooks, financeBoards, financeTemplates, fiscalYears } from "@/lib/db/schema";
import { finalStatusIds } from "@/lib/application-board-roles";
import { systemUserId } from "@/lib/system-user";
import { getAccounts } from "@/lib/accounts";
import { fiscalYearDeletionBlockers, fiscalYearOverview, movableEntries, openCardsOfBoard, yearAccountRemovalBlockers, yearBoardRemovalBlockers } from "@/lib/fiscal-years";
import { formatCents } from "@/lib/money";
import { Badge } from "@/components/ui/Badge";
import { BackLink } from "@/components/ui/BackLink";
import { CreateApplicationBoardForm } from "@/components/admin/CreateApplicationBoardForm";
import {
  AddYearAccountForm, ArchiveYearButton, AssignBoardForm, CloseResourceButton, DeleteYearButton, MoveEntriesForm, RemoveYearAccountButton, RemoveYearBoardButton, TransferCardsForm,
} from "@/components/admin/years/YearForms";

function Status({ closedAt }: { closedAt: Date | null }) {
  return closedAt ? <Badge tone="locked">Gesperrt</Badge> : <Badge tone="brand">Offen</Badge>;
}

export default async function AdminYearPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const sysId = await systemUserId();
  const id = Number((await params).id);
  const year = Number.isSafeInteger(id) ? await fiscalYearOverview(id) : null;
  if (!year) notFound();
  const archived = !!year.archivedAt;
  const allAccounts = await getAccounts();
  const memberIds = year.accounts.map((a) => a.accountId);
  // Entfernen nur, solange wirklich nichts am Konto hängt.
  const removable = new Set<number>();
  if (!archived) for (const row of year.accounts) if (!(await yearAccountRemovalBlockers(year.id, row.accountId)).length) removable.add(row.accountId);
  const removableBoards = new Set<number>();
  if (!archived) for (const row of year.boards) if (!(await yearBoardRemovalBlockers(year.id, row.id)).length) removableBoards.add(row.id);

  // Nur Kassenbücher, die der Admin selbst verwalten darf (eigene oder System-Kassenbücher).
  const manageableBook = or(eq(cashbooks.ownerId, sysId), eq(cashbooks.ownerId, admin.id));
  const freeCashbooks = archived ? [] : await db.select({ id: cashbooks.id, name: cashbooks.name }).from(cashbooks)
    .where(and(activeRows.cashbooks, isNull(cashbooks.accountId), eq(cashbooks.year, year.year), isNull(cashbooks.closedAt), manageableBook)).orderBy(asc(cashbooks.name));
  const freeFinances = archived ? [] : await db.select({ id: financeBoards.id, name: financeBoards.name }).from(financeBoards)
    .where(and(activeRows.financeBoards, isNull(financeBoards.accountId), isNull(financeBoards.closedAt))).orderBy(asc(financeBoards.name));
  const financeTemplateRows = await db.select({ id: financeTemplates.id, name: financeTemplates.name }).from(financeTemplates).where(activeRows.financeTemplates).orderBy(asc(financeTemplates.name));
  const freeBoards = archived ? [] : await db.select({ id: boards.id, name: boards.name }).from(boards)
    .where(and(activeRows.boards, eq(boards.isApplicationBoard, true), isNull(boards.fiscalYearId), isNull(boards.inventoryBoardId), isNull(boards.closedAt))).orderBy(asc(boards.name));

  // Carry-over targets: application boards of other open years (excluding final and lock columns).
  const otherYears = await db.select().from(fiscalYears).where(and(isNull(fiscalYears.archivedAt)));
  const targetBoards = archived ? [] : await db.select({
    id: boards.id, name: boards.name, fiscalYearId: boards.fiscalYearId,
    completedStatusId: boards.completedStatusId, expiredStatusId: boards.expiredStatusId, rejectedStatusId: boards.rejectedStatusId, withdrawnStatusId: boards.withdrawnStatusId,
  }).from(boards)
    .where(and(activeRows.boards, eq(boards.isApplicationBoard, true), isNull(boards.closedAt), inArray(boards.fiscalYearId, otherYears.filter((y) => y.id !== year.id).map((y) => y.id).concat([-1])))).orderBy(asc(boards.name));
  const targetStatuses = targetBoards.length ? await db.select({ id: boardStatuses.id, name: boardStatuses.name, boardId: boardStatuses.boardId, isLockColumn: boardStatuses.isLockColumn }).from(boardStatuses)
    .where(and(activeRows.boardStatuses, inArray(boardStatuses.boardId, targetBoards.map((b) => b.id)))).orderBy(asc(boardStatuses.position)) : [];
  const targets = targetBoards.map((b) => {
    const finals = new Set(finalStatusIds(b));
    return {
      id: b.id,
      name: `${b.name} (${otherYears.find((y) => y.id === b.fiscalYearId)?.year})`,
      statuses: targetStatuses.filter((s) => s.boardId === b.id && !s.isLockColumn && !finals.has(s.id)).map((s) => ({ id: s.id, name: s.name })),
    };
  });
  const transfers = [];
  if (!archived) for (const row of year.boards.filter((b) => !b.closedAt)) {
    const [board] = await db.select().from(boards).where(eq(boards.id, row.id));
    const open = board ? await openCardsOfBoard(board) : [];
    if (open.length) transfers.push({ board: { id: row.id, name: row.name }, cards: open.map((c) => ({ id: c.id, label: [c.number, c.title].filter(Boolean).join(" · "), statusName: c.statusName })) });
  }

  // Cashbook entries without booking date and the next open cashbook of the same account.
  const moves = [];
  if (!archived) for (const row of year.accounts) {
    if (!row.cashbook || row.cashbook.closedAt) continue;
    const [next] = await db.select().from(cashbooks).where(and(activeRows.cashbooks, eq(cashbooks.accountId, row.accountId), gt(cashbooks.year, year.year), isNull(cashbooks.closedAt), manageableBook)).orderBy(asc(cashbooks.year)).limit(1);
    const entries = await movableEntries(row.cashbook.id, next?.id ?? null);
    if (entries.length) moves.push({ account: row, next: next ? { id: next.id, name: next.name } : null, entries: entries.map((e) => ({ id: e.id, label: `${e.bookingNumber ?? (e.state === "draft" ? "Entwurf" : "Zur Unterschrift")} · ${e.number}`, detail: `${formatCents(e.amount)} · HT ${e.budgetTitle} · ${e.holder}`, blocked: e.blocked, titleMissing: e.titleMissing })) });
  }

  const allClosed = year.boards.every((b) => b.closedAt) && year.accounts.every((a) => (!a.cashbook || a.cashbook.closedAt) && (!a.financeBoard || a.financeBoard.closedAt));
  const boardsClosed = year.boards.every((b) => b.closedAt);
  const booksClosed = year.accounts.every((a) => !a.cashbook || a.cashbook.closedAt);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <BackLink href="/admin/jahre">Jahre-Übersicht</BackLink>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="flex items-center gap-3 text-xl font-bold text-primary"><span className="tabular-nums">Haushaltsjahr {year.year}</span>{archived ? <Badge tone="neutral">Archiviert</Badge> : <Badge tone="brand">Offen</Badge>}</h2>
          <div className="flex flex-wrap gap-2">
            {!archived && !(await fiscalYearDeletionBlockers(year.id)).length && <DeleteYearButton yearId={year.id} year={year.year} />}
            {!archived && allClosed && (year.boards.length + year.accounts.length > 0) && <ArchiveYearButton yearId={year.id} year={year.year} />}
          </div>
          {archived && <Link href={`/archiv/${year.year}`} className="btn-secondary">Im Archiv öffnen</Link>}
        </div>
        {!archived && <p className="max-w-3xl text-sm text-secondary">Reihenfolge des Abschlusses: zuerst alle Antragsboards sperren, dann alle Kassenbücher, dann alle Finanzübersichten. Danach kann das Jahr archiviert werden. Gesperrte Bereiche sind endgültig unveränderlich, auch für Admins.</p>}
      </div>

      <section className="card space-y-4 p-5">
        <h3 className="text-base font-semibold text-primary">Konten, Kassenbücher und Finanzübersichten</h3>
        {year.accounts.length === 0 ? <p className="text-sm text-slate-500">Diesem Jahr sind noch keine Konten zugeordnet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead><tr className="border-b border-subtle text-left text-xs font-medium text-secondary"><th className="py-2 pr-4">Konto</th><th className="py-2 pr-4">Kassenbuch</th><th className="py-2">Finanzübersicht</th></tr></thead>
              <tbody className="divide-y divide-subtle">
                {year.accounts.map((row) => (
                  <tr key={row.accountId} className="align-top">
                    <td className="py-3 pr-4"><div className="flex flex-wrap items-center gap-2"><span className="font-medium text-primary">{row.accountName}</span>{removable.has(row.accountId) && <RemoveYearAccountButton yearId={year.id} accountId={row.accountId} accountName={row.accountName} year={year.year} />}</div></td>
                    <td className="py-3 pr-4">{row.cashbook ? <div className="flex flex-wrap items-center gap-2"><Link className="text-link hover:underline" href={`/intern/kassenbuch/${row.cashbook.id}`}>{row.cashbook.name}</Link><Status closedAt={row.cashbook.closedAt} />{!archived && !row.cashbook.closedAt && boardsClosed && <CloseResourceButton kind="cashbook" yearId={year.id} id={row.cashbook.id} name={row.cashbook.name} />}</div> : <span className="text-muted">—</span>}</td>
                    <td className="py-3">{row.financeBoard ? <div className="flex flex-wrap items-center gap-2"><Link className="text-link hover:underline" href={`/finanzen/${row.financeBoard.id}`}>{row.financeBoard.name}</Link><Status closedAt={row.financeBoard.closedAt} />{!archived && !row.financeBoard.closedAt && booksClosed && <CloseResourceButton kind="finance" yearId={year.id} id={row.financeBoard.id} name={row.financeBoard.name} />}</div> : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!archived && !boardsClosed && year.accounts.some((a) => a.cashbook && !a.cashbook.closedAt) && <p className="text-xs text-slate-500">Kassenbücher lassen sich sperren, sobald alle Antragsboards des Jahres gesperrt sind; Finanzübersichten, sobald alle Kassenbücher gesperrt sind.</p>}
        {!archived && <div className="border-t border-subtle pt-4"><AddYearAccountForm yearId={year.id} accounts={allAccounts.filter((a) => !memberIds.includes(a.id)).map((a) => ({ id: a.id, name: a.name }))} cashbooks={freeCashbooks} financeBoards={freeFinances} templates={financeTemplateRows} /></div>}
      </section>

      <section className="card space-y-4 p-5">
        <h3 className="text-base font-semibold text-primary">Antragsboards</h3>
        {year.boards.length === 0 ? <p className="text-sm text-slate-500">Diesem Jahr sind noch keine Antragsboards zugeordnet.</p> : (
          <ul className="divide-y divide-subtle text-sm">
            {year.boards.map((board) => (
              <li key={board.id} className="flex flex-wrap items-center gap-2 py-3">
                <Link className="font-medium text-link hover:underline" href={`/intern/board/${board.id}`}>{board.name}</Link>
                <Status closedAt={board.closedAt} />
                {!archived && !board.closedAt && <CloseResourceButton kind="board" yearId={year.id} id={board.id} name={board.name} />}
                {removableBoards.has(board.id) && <RemoveYearBoardButton yearId={year.id} boardId={board.id} boardName={board.name} year={year.year} />}
              </li>
            ))}
          </ul>
        )}
        {!archived && <p className="text-xs text-slate-500">Ein Antragsboard lässt sich sperren, wenn alle Karten in „Zahlungen abgeschlossen“, „Verfallen“ oder „Abgelehnt“ stehen (Board-Einstellungen → Sperrspalten und Abschlussspalten) und sein Papierkorb leer ist. Offene Karten können unten in ein Antragsboard eines anderen Jahres übertragen werden. Die erlaubten Konten wählst du in den Board-Einstellungen unter „Konten“.</p>}
        {!archived && <AssignBoardForm yearId={year.id} boards={freeBoards} />}
        {!archived && <CreateApplicationBoardForm templates={await listTemplateOptions()} fiscalYearId={year.id} />}
      </section>

      {!archived && (
        <section className="card space-y-5 p-5">
          <div>
            <h3 className="text-base font-semibold text-primary">Übertrag ins Folgejahr</h3>
            <p className="mt-1 text-sm text-secondary">Offene Anträge und Kassenbuchvorgänge ohne Buchungstag lassen sich einzeln in das nächste Jahr verschieben. Dafür muss das Folgejahr mit Antragsboards bzw. dem Kassenbuch desselben Kontos angelegt sein.</p>
          </div>
          <div className="space-y-5">
            <h4 className="text-sm font-semibold text-primary">Karten</h4>
            {transfers.length === 0 ? <p className="text-sm text-slate-500">Keine offenen Karten auf offenen Antragsboards dieses Jahres.</p> : !targets.length ? <p className="text-sm text-slate-500">Es gibt noch kein offenes Antragsboard in einem anderen Haushaltsjahr.</p> : transfers.map((row) => <TransferCardsForm key={row.board.id} yearId={year.id} board={row.board} cards={row.cards} targets={targets} />)}
          </div>
          <div className="space-y-5 border-t border-subtle pt-5">
            <h4 className="text-sm font-semibold text-primary">Kassenbuchvorgänge ohne Buchungstag</h4>
            {moves.length === 0 ? <p className="text-sm text-slate-500">Alle Buchungen haben einen Buchungstag; es gibt keine offenen Entwürfe.</p> : moves.map((row) => (
              <div key={row.account.accountId} className="space-y-3">
                <p className="text-sm font-medium text-primary">{row.account.cashbook!.name}{row.next ? ` → ${row.next.name}` : ""}</p>
                {row.next ? <MoveEntriesForm yearId={year.id} targetId={row.next.id} targetName={row.next.name} entries={row.entries} /> : <p className="text-sm text-slate-500">Für „{row.account.accountName}“ gibt es noch kein Kassenbuch in einem späteren Jahr. Lege das Folgejahr an und füge das Konto hinzu.</p>}
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
