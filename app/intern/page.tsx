// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { additionalOwnedIds } from "@/lib/board-ownership";
import Link from "next/link";
import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import { db } from "@/lib/db";
import { boards as boardsTable, cards, userTaskPrefs } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { getAccessibleBoards } from "@/lib/authz";
import { getAccessibleFinanceBoards } from "@/lib/finance";
import {
  sortByUserBoardOrder,
  sortByUserFinanceBoardOrder,
  sortByUserInventoryBoardOrder,
} from "@/lib/board-order";
import { getAccessibleInventoryBoards } from "@/lib/inventory";
import { normalizeHomePref } from "@/lib/home-dashboard";
import { loadTaskOverviewData } from "@/lib/task-overview-data";
import { SortableBoardGrid } from "@/components/SortableBoardGrid";
import { TaskOverview } from "@/components/TaskOverview";
import { HomeDashboard } from "@/components/HomeDashboard";
import { reorderBoardsAction } from "./actions";
import { Plus, Columns3, ChartPie, Package, CloudAlert, CircleCheckBig, Clock, CalendarClock } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { Callout } from "@/components/ui/Callout";
import { todayInBerlin } from "@/lib/dates";
import { reorderFinanceBoardsAction } from "../finanzen/actions";
import { reorderInventoryBoardsAction } from "./inventar/actions";
import { accessibleAreas, accessibleMeetings } from "@/lib/meetings/access";
import { sortByPersonalOrder } from "@/lib/board-order";
import { MeetingAreaGrid } from "@/components/meetings/AreaGrid";
import { RegisterGrid, loadRegisterTiles } from "@/components/resolutions/RegisterGrid";
import { CashbookGrid, loadCashbookTiles } from "@/components/cashbook/CashbookGrid";
import { RoadmapGrid } from "@/components/roadmaps/RoadmapGrid";
import { loadMyGoals, loadRoadmapTiles } from "@/lib/roadmaps/query";
import type { TaskPrefs } from "./aufgaben/actions";

export default async function InternHome() {
  const user = await requireUser();
  const boardOwnerships=new Set((await additionalOwnedIds("board",user.id)).map(r=>r.id));
  const financeOwnerships=new Set((await additionalOwnedIds("finance",user.id)).map(r=>r.id));
  const inventoryOwnerships=new Set((await additionalOwnedIds("inventory",user.id)).map(r=>r.id));


  const [prefRow] = await db
    .select({ config: userTaskPrefs.config })
    .from(userTaskPrefs)
    .where(eq(userTaskPrefs.userId, user.id))
    .limit(1);
  const prefs = (prefRow?.config as TaskPrefs) ?? {};
  const home = normalizeHomePref(prefs.home);

  // --- Meine Aufgaben ---
  const [taskData, myGoals] = await Promise.all([loadTaskOverviewData(user), loadMyGoals(user)]);
  const tasksNode = (
    <TaskOverview
      cards={taskData.cards}
      boards={taskData.boards}
      statusesByBoard={taskData.statusesByBoard}
      priorities={taskData.priorities}
      prefs={prefs}
      goals={myGoals}
    />
  );

  // --- Boards ---
  const boards = await sortByUserBoardOrder(
    user.id,
    await getAccessibleBoards(user),
  );

  // --- Nextcloud-Archiv-Dauerfehler (> 24 h) auf zugänglichen Boards ---
  const accessibleBoardIds = boards.map((b) => b.id);
  const archiveFailures = accessibleBoardIds.length
    ? await db
        .select({
          id: cards.id,
          title: cards.title,
          boardName: boardsTable.name,
          error: cards.archiveLastError,
        })
        .from(cards)
        .innerJoin(boardsTable, eq(boardsTable.id, cards.boardId))
        .where(
          trashAnd(activeRows.cards, and(
            inArray(cards.boardId, accessibleBoardIds),
            eq(cards.archivePending, true),
            isNull(cards.nextcloudLink),
            lte(
              cards.archiveFirstFailedAt,
              new Date(Date.now() - 24 * 60 * 60 * 1000),
            ),
          )),
        )
    : [];
  const boardsNode = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-xl font-bold text-primary">Deine Boards</h2>
        <div className="flex items-center gap-2">
          <Link href="/intern/boards" className="px-2 text-sm font-medium text-link hover:text-link-hover hover:underline">Alle anzeigen</Link>
          <Link href="/intern/board/neu" className="btn-primary btn-sm">
            <Icon icon={Plus} />
            Neues Board
          </Link>
        </div>
      </div>
      {boards.length === 0 ? (
        <div className="card">
          <EmptyState icon={Columns3} title="Du hast noch keine Boards." description="Boards sammeln Anträge und Aufgaben in Spalten. Lege dein erstes Board an oder lass dir eines freigeben." />
        </div>
      ) : (
        <SortableBoardGrid
          hrefBase="/intern/board/"
          action={reorderBoardsAction}
          boards={boards.map((b) => ({
            id: b.id,
            name: b.name,
            description: b.description,
            isOwner: b.ownerId === user.id || boardOwnerships.has(b.id),
            isSystemBoard: b.inventoryBoardId != null,
          }))}
        />
      )}
    </div>
  );

  // --- Finanzübersichten ---
  const financeBoards = await sortByUserFinanceBoardOrder(
    user.id,
    await getAccessibleFinanceBoards(user),
  );
  const financesNode = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-xl font-bold text-primary">Finanzübersichten</h2>
      </div>
      {financeBoards.length === 0 ? (
        <div className="card">
          <EmptyState icon={ChartPie} title="Noch keine Finanzübersicht." description="Finanzübersichten zeigen Haushaltsplan und Ausgaben. Sie werden von der Administration angelegt und freigegeben." />
        </div>
      ) : (
        <SortableBoardGrid
          hrefBase="/finanzen/"
          action={reorderFinanceBoardsAction}
          boards={financeBoards.map((fb) => ({
            id: fb.id,
            name: fb.name,
            description: fb.description,
            isOwner: fb.ownerId === user.id || financeOwnerships.has(fb.id),
          }))}
        />
      )}
    </div>
  );

  // --- Inventare ---
  const inventoryBoards = await sortByUserInventoryBoardOrder(
    user.id,
    await getAccessibleInventoryBoards(user),
  );
  const inventoriesNode = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h2 className="text-xl font-bold text-primary">Deine Inventare</h2>
        <div className="flex items-center gap-2">
          <Link href="/intern/inventar" className="px-2 text-sm font-medium text-link hover:text-link-hover hover:underline">Alle anzeigen</Link>
          <Link href="/intern/inventar/neu" className="btn-primary btn-sm"><Icon icon={Plus} />Neues Inventar</Link>
        </div>
      </div>
      {inventoryBoards.length === 0 ? (
        <div className="card"><EmptyState icon={Package} title="Du hast noch kein Inventar." description="Inventare verwalten Gegenstände und deren Ausleihe." /></div>
      ) : (
        <SortableBoardGrid
          hrefBase="/intern/inventar/"
          action={reorderInventoryBoardsAction}
          boards={inventoryBoards.map(board => ({ id: board.id, name: board.name, description: board.description, isOwner: board.ownerId === user.id || inventoryOwnerships.has(board.id) }))}
        />
      )}
    </div>
  );

  // --- Vorhaben, Sitzungsbereiche, Beschlussregister, Kassenbücher ---
  // Nur mit mindestens einem zugänglichen Eintrag verfügbar (sonst weder Abschnitt noch Auswahl).
  const sectionHeader = (title: string, links: { href: string; label: string }[], create?: { href: string; label: string }) => (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h2 className="text-xl font-bold text-primary">{title}</h2>
      <div className="flex items-center gap-2">
        {links.map((link) => <Link key={link.href} href={link.href} className="px-2 text-sm font-medium text-link hover:text-link-hover hover:underline">{link.label}</Link>)}
        {create && <Link href={create.href} className="btn-primary btn-sm"><Icon icon={Plus} />{create.label}</Link>}
      </div>
    </div>
  );
  const [meetingAreas, meetingRows, registerTiles, cashbookTiles, roadmapTiles] = await Promise.all([
    accessibleAreas(user).then((rows) => sortByPersonalOrder("meeting_area", user.id, rows)),
    accessibleMeetings(user),
    loadRegisterTiles(user),
    loadCashbookTiles(user),
    loadRoadmapTiles(user),
  ]);
  const today = todayInBerlin();
  // Vergangene Vorhaben stehen nur auf der Übersichtsseite.
  const currentRoadmaps = roadmapTiles.filter((tile) => tile.endsOn == null || tile.endsOn >= today);
  const roadmapsNode = currentRoadmaps.length > 0 && (
    <div className="space-y-3">
      {sectionHeader("Deine Vorhaben", [{ href: "/intern/vorhaben", label: "Alle anzeigen" }], { href: "/intern/vorhaben/neu", label: "Neues Vorhaben" })}
      <RoadmapGrid tiles={currentRoadmaps} />
    </div>
  );
  const meetingsNode = meetingAreas.length > 0 && (
    <div className="space-y-3">
      {sectionHeader("Deine Sitzungsbereiche", [{ href: "/intern/sitzungen", label: "Alle anzeigen" }])}
      <MeetingAreaGrid areas={meetingAreas} meetings={meetingRows} />
    </div>
  );
  const resolutionsNode = registerTiles.registers.length > 0 && (
    <div className="space-y-3">
      {sectionHeader("Beschlussregister", [{ href: "/intern/beschlussregister/gesamt", label: "Gesamtregister" }, { href: "/intern/beschlussregister", label: "Alle anzeigen" }])}
      <RegisterGrid registers={registerTiles.registers} counts={registerTiles.counts} />
    </div>
  );
  const cashbooksNode = cashbookTiles.length > 0 && (
    <div className="space-y-3">
      {sectionHeader("Deine Kassenbücher", [{ href: "/intern/kassenbuch", label: "Alle anzeigen" }])}
      <CashbookGrid books={cashbookTiles} />
    </div>
  );

  // „Heute“: handlungsrelevante Zeilen aus bereits geladenen Aufgaben.
  const weekAhead = new Date(`${today}T12:00:00Z`);
  weekAhead.setUTCDate(weekAhead.getUTCDate() + 7);
  const weekLimit = weekAhead.toISOString().slice(0, 10);
  const dueDates = [...taskData.cards.map((card) => card.deadline), ...myGoals.map((goal) => goal.due)].filter((date): date is string => date != null);
  const overdueCount = dueDates.filter((date) => date < today).length;
  const dueSoonCount = dueDates.filter((date) => date >= today && date <= weekLimit).length;

  return (
    <div className="mx-auto max-w-wide space-y-6">
      {archiveFailures.length > 0 && (
        <Callout tone="danger" icon={CloudAlert} title="Nextcloud-Archivierung seit über 24 h fehlgeschlagen">
          <p>
            Diese Anträge konnten nicht ins Nextcloud-Archiv hochgeladen werden
            (die App versucht es weiter automatisch). Bitte Verbindung und
            Zugangsdaten in den Board-Einstellungen prüfen.
          </p>
          <ul className="mt-2 space-y-1">
            {archiveFailures.map((f) => (
              <li key={f.id}>
                <Link
                  href={`/intern/card/${f.id}`}
                  className="font-medium text-danger-800 underline-offset-2 hover:underline"
                >
                  {f.title}
                </Link>
                <span className="text-danger-700">
                  {" — "}
                  {f.boardName}
                  {f.error ? `: ${f.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Callout>
      )}
      <HomeDashboard
        today={(
          <section aria-label="Heute" className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle bg-surface-hover px-5 py-3">
              <h2 className="text-sm font-semibold uppercase tracking-[0.06em] text-muted">Heute</h2>
              {overdueCount === 0 && dueSoonCount === 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-medium text-success-800 ring-1 ring-inset ring-success-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-success-600" aria-hidden />
                  Alles im Plan
                </span>
              )}
            </div>
            <div className="p-4 sm:p-5">
              {overdueCount === 0 && dueSoonCount === 0 ? (
                <p className="flex items-center gap-3 text-sm text-secondary">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-success-50 text-success-600 ring-1 ring-inset ring-success-200/70">
                    <Icon icon={CircleCheckBig} size={18} />
                  </span>
                  <span>Alles im Plan. Keine überfälligen oder bald fälligen Aufgaben.</span>
                </p>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2">
                  {overdueCount > 0 && (
                    <li>
                      <Link
                        href="/intern/aufgaben"
                        className="group flex items-center gap-3.5 rounded-xl border border-danger-200/80 bg-danger-50/55 px-4 py-3 text-sm text-primary transition-[border-color,background-color,box-shadow] duration-fast hover:border-danger-300 hover:bg-danger-50 hover:shadow-xs"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-danger-600 shadow-xs ring-1 ring-inset ring-danger-200/70">
                          <Icon icon={Clock} size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block text-lg font-bold leading-tight tabular-nums text-danger-800">{overdueCount}</strong>
                          <span className="text-small text-danger-800/90 group-hover:underline">
                            {overdueCount === 1 ? "Aufgabe ist" : "Aufgaben sind"} überfällig
                          </span>
                        </span>
                      </Link>
                    </li>
                  )}
                  {dueSoonCount > 0 && (
                    <li>
                      <Link
                        href="/intern/aufgaben"
                        className="group flex items-center gap-3.5 rounded-xl border border-warning-200/90 bg-warning-50/65 px-4 py-3 text-sm text-primary transition-[border-color,background-color,box-shadow] duration-fast hover:border-warning-300 hover:bg-warning-50 hover:shadow-xs"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface text-warning-600 shadow-xs ring-1 ring-inset ring-warning-200/80">
                          <Icon icon={CalendarClock} size={18} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block text-lg font-bold leading-tight tabular-nums text-warning-800">{dueSoonCount}</strong>
                          <span className="text-small text-warning-800/90 group-hover:underline">
                            {dueSoonCount === 1 ? "Aufgabe wird" : "Aufgaben werden"} in den nächsten 7 Tagen fällig
                          </span>
                        </span>
                      </Link>
                    </li>
                  )}
                </ul>
              )}
            </div>
          </section>
        )}
        home={home}
        sections={{
          tasks: tasksNode,
          boards: boardsNode,
          ...(roadmapsNode ? { roadmaps: roadmapsNode } : {}),
          finances: financesNode,
          inventories: inventoriesNode,
          ...(meetingsNode ? { meetings: meetingsNode } : {}),
          ...(resolutionsNode ? { resolutions: resolutionsNode } : {}),
          ...(cashbooksNode ? { cashbooks: cashbooksNode } : {}),
        }}
      />
    </div>
  );
}
