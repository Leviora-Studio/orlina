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
  const taskData = await loadTaskOverviewData(user);
  const tasksNode = (
    <TaskOverview
      cards={taskData.cards}
      boards={taskData.boards}
      statusesByBoard={taskData.statusesByBoard}
      priorities={taskData.priorities}
      prefs={prefs}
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

  // „Heute“: handlungsrelevante Zeilen aus bereits geladenen Aufgaben.
  const today = todayInBerlin();
  const weekAhead = new Date(`${today}T12:00:00Z`);
  weekAhead.setUTCDate(weekAhead.getUTCDate() + 7);
  const weekLimit = weekAhead.toISOString().slice(0, 10);
  const overdueCount = taskData.cards.filter((card) => card.deadline != null && card.deadline < today).length;
  const dueSoonCount = taskData.cards.filter((card) => card.deadline != null && card.deadline >= today && card.deadline <= weekLimit).length;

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
          <section aria-label="Heute" className="card px-5 py-4">
        <h2 className="text-base font-semibold text-primary">Heute</h2>
        {overdueCount === 0 && dueSoonCount === 0 ? (
          <p className="mt-2 flex items-center gap-2 text-sm text-secondary">
            <Icon icon={CircleCheckBig} className="text-success-600" />
            Alles im Plan. Keine überfälligen oder bald fälligen Aufgaben.
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-subtle">
            {overdueCount > 0 && (
              <li>
                <Link href="/intern/aufgaben" className="flex items-center gap-3 py-2 text-sm text-primary hover:text-brand-700">
                  <Icon icon={Clock} className="text-danger-600" />
                  <span className="flex-1"><strong className="font-semibold tabular-nums">{overdueCount}</strong> {overdueCount === 1 ? "Aufgabe ist" : "Aufgaben sind"} überfällig</span>
                </Link>
              </li>
            )}
            {dueSoonCount > 0 && (
              <li>
                <Link href="/intern/aufgaben" className="flex items-center gap-3 py-2 text-sm text-primary hover:text-brand-700">
                  <Icon icon={CalendarClock} className="text-warning-600" />
                  <span className="flex-1"><strong className="font-semibold tabular-nums">{dueSoonCount}</strong> {dueSoonCount === 1 ? "Aufgabe wird" : "Aufgaben werden"} in den nächsten 7 Tagen fällig</span>
                </Link>
              </li>
            )}
          </ul>
        )}
      </section>
        )}
        home={home}
        tasks={tasksNode}
        boards={boardsNode}
        finances={financesNode}
        inventories={inventoriesNode}
      />
    </div>
  );
}
