// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import type { User } from "@/lib/db/schema";
import { accessibleCashbooks } from "@/lib/cashbook/access";
import { getAccessibleFinanceBoards } from "@/lib/finance";
import { getAccessibleBoards } from "@/lib/authz";
import { getAccessibleInventoryBoards } from "@/lib/inventory";
import { accessibleAreas } from "@/lib/meetings/access";
import { accessibleRegisters } from "@/lib/resolutions/access";
import { accessibleRoadmaps } from "@/lib/roadmaps/access";
import { sortByUserBoardOrder } from "@/lib/board-order";
import { Avatar } from "@/components/Avatar";
import { BottomNav } from "@/components/BottomNav";
import { CommandPalette } from "./CommandPalette";
import { MobileSearchButton } from "./MobileSearchButton";
import { Sidebar } from "./Sidebar";
import { SIDEBAR_COOKIE, parseSidebarMode } from "./sidebar-mode";
import { navGroups, type NavContext, type PaletteEntry } from "./nav-items";
import { isArchiveReader } from "@/lib/archive-access";

function avatarUrl(user: User): string | null {
  return user.avatarPath ? `/api/avatar/${user.id}` : null;
}

/**
 * Internal application frame (DESIGN.md §4.1/§4.2): collapsible sidebar from md,
 * compact mobile header and the bottom tab bar below md.
 * Loads only navigation data the user can already access.
 */
export async function AppShell({ user, children }: { user: User; children: ReactNode }) {
  const [cashbooks, financeBoards, boards, inventories, areas, registers, roadmaps] = await Promise.all([
    accessibleCashbooks(user),
    getAccessibleFinanceBoards(user),
    getAccessibleBoards(user).then((list) => sortByUserBoardOrder(user.id, list)),
    getAccessibleInventoryBoards(user),
    accessibleAreas(user),
    accessibleRegisters(user),
    accessibleRoadmaps(user),
  ]);
  const context: NavContext = {
    role: user.role,
    hasCashbook: cashbooks.length > 0,
    hasFinance: financeBoards.length > 0,
    hasArchive: await isArchiveReader(user),
  };
  const displayName = user.name?.trim() || user.username;
  const cookieStore = await cookies();
  const sidebarMode = parseSidebarMode(cookieStore.get(SIDEBAR_COOKIE)?.value);

  const palette: PaletteEntry[] = [
    ...navGroups(context).flatMap((group) =>
      group.items.map((item) => ({ id: `nav-${item.key}`, label: item.label, hint: group.label ?? "", href: item.href, group: "Bereiche" })),
    ),
    { id: "nav-account", label: "Mein Konto", hint: "Profil, Signatur, Tokens", href: "/intern/konto", group: "Bereiche" },
    { id: "action-board", label: "Neues Board erstellen", hint: "Aktion", href: "/intern/board/neu", group: "Aktionen" },
    { id: "action-roadmap", label: "Neues Vorhaben erstellen", hint: "Aktion", href: "/intern/vorhaben/neu", group: "Aktionen" },
    { id: "action-inventory", label: "Neues Inventar erstellen", hint: "Aktion", href: "/intern/inventar/neu", group: "Aktionen" },
    ...boards.map((board) => ({ id: `board-${board.id}`, label: board.name, hint: board.inventoryBoardId != null ? "Leihvorgänge" : "Board", href: `/intern/board/${board.id}`, group: "Boards" })),
    ...roadmaps.map((roadmap) => ({ id: `roadmap-${roadmap.id}`, label: roadmap.name, hint: "Vorhaben", href: `/intern/vorhaben/${roadmap.id}`, group: "Vorhaben" })),
    ...areas.map((area) => ({ id: `area-${area.id}`, label: area.name, hint: "Sitzungsbereich", href: `/intern/sitzungen/bereich/${area.id}`, group: "Sitzungen" })),
    ...registers.map((register) => ({ id: `resolutions-${register.id}`, label: register.name, hint: "Beschlussregister", href: `/intern/beschlussregister/${register.id}`, group: "Beschlussregister" })),
    ...financeBoards.map((board) => ({ id: `finance-${board.id}`, label: board.name, hint: "Finanzübersicht", href: `/finanzen/${board.id}`, group: "Finanzen" })),
    ...cashbooks.map((book) => ({ id: `cashbook-${book.id}`, label: book.name, hint: "Kassenbuch", href: `/intern/kassenbuch/${book.id}`, group: "Finanzen" })),
    ...inventories.map((inventory) => ({ id: `inventory-${inventory.id}`, label: inventory.name, hint: "Inventar", href: `/intern/inventar/${inventory.id}`, group: "Inventar" })),
  ];

  return (
    <div className="app-shell min-h-screen md:flex">
      <a
        href="#main"
        className="sr-only z-toast rounded-lg bg-surface px-4 py-2 text-sm font-medium text-primary shadow-lg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Zum Inhalt springen
      </a>
      <Sidebar
        context={context}
        displayName={displayName}
        avatarSrc={avatarUrl(user)}
        initialMode={sidebarMode}
        search={<CommandPalette entries={palette} />}
      />
      <div className="min-w-0 flex-1">
        <header className="bg-executive-navy sticky top-0 z-topbar flex h-14 items-center justify-between gap-2 border-b border-white/10 px-4 text-white shadow-sm md:hidden">
          <Link href="/intern" className="flex items-center rounded-md focus-visible:shadow-focus focus-visible:outline-none">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/orlina-logo-dark.svg" alt="Orlina" className="h-9 w-auto" />
          </Link>
          <div className="flex items-center gap-1.5">
            <MobileSearchButton />
            <Link href="/intern/konto" aria-label="Konto" className="rounded-full focus-visible:shadow-focus focus-visible:outline-none">
              <Avatar username={displayName} src={avatarUrl(user)} size={32} className="ring-2 ring-white/20" />
            </Link>
          </div>
        </header>
        <main id="main" className="w-full px-4 pb-28 pt-6 md:px-7 md:pb-12 md:pt-7 xl:px-10">
          {children}
        </main>
      </div>
      <BottomNav
        hasCashbook={context.hasCashbook}
        hasFinance={context.hasFinance}
        hasArchive={context.hasArchive}
        role={user.role}
        displayName={displayName}
        avatarSrc={avatarUrl(user)}
      />
    </div>
  );
}
