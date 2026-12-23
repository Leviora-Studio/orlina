// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/**
 * Shared navigation model for the desktop sidebar, bottom navigation, "Mehr" sheet and
 * command palette (DESIGN.md §4). Finance and cashbook only with access,
 * archive only for archive readers, templates/admin only by role.
 */
export type NavRole = "admin" | "template_manager" | "user";

export type NavKey =
  | "home"
  | "tasks"
  | "boards"
  | "roadmaps"
  | "meetings"
  | "resolutions"
  | "finance"
  | "cashbook"
  | "inventory"
  | "archive"
  | "verify"
  | "templates"
  | "admin";

export type NavItem = { key: NavKey; href: string; label: string };
export type NavGroup = { label: string | null; items: NavItem[] };

export type NavContext = {
  role: NavRole;
  hasFinance: boolean;
  hasCashbook: boolean;
  /** Archiv-Freigabe (oder Admin): Reiter „Archiv“ sichtbar. */
  hasArchive?: boolean;
};

export function navGroups({ role, hasFinance, hasCashbook, hasArchive = false }: NavContext): NavGroup[] {
  const groups: NavGroup[] = [
    {
      label: null,
      items: [
        { key: "home", href: "/intern", label: "Startseite" },
        { key: "tasks", href: "/intern/aufgaben", label: "Aufgaben" },
      ],
    },
    {
      label: "Arbeit",
      items: [
        { key: "boards", href: "/intern/boards", label: "Boards" },
        { key: "roadmaps", href: "/intern/vorhaben", label: "Vorhaben" },
        { key: "meetings", href: "/intern/sitzungen", label: "Sitzungen" },
        { key: "resolutions", href: "/intern/beschlussregister", label: "Beschlussregister" },
      ],
    },
    {
      label: "Finanzen",
      items: [
        ...(hasFinance ? [{ key: "finance" as const, href: "/finanzen", label: "Finanzen" }] : []),
        ...(hasCashbook ? [{ key: "cashbook" as const, href: "/intern/kassenbuch", label: "Kassenbuch" }] : []),
      ],
    },
    {
      label: "Ressourcen",
      items: [
        { key: "inventory", href: "/intern/inventar", label: "Inventar" },
        ...(hasArchive ? [{ key: "archive" as const, href: "/archiv", label: "Archiv" }] : []),
        { key: "verify", href: "/intern/datei-pruefen", label: "Datei prüfen" },
      ],
    },
    {
      label: "Verwaltung",
      items: [
        ...(role === "admin" || role === "template_manager"
          ? [{ key: "templates" as const, href: "/vorlagen", label: "Vorlagen" }]
          : []),
        ...(role === "admin" ? [{ key: "admin" as const, href: "/admin", label: "Admin Panel" }] : []),
      ],
    },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** Active-state rules (previously spread over BottomNav.TABS.match). */
export function isNavActive(key: NavKey, pathname: string): boolean {
  switch (key) {
    case "home":
      return pathname === "/intern";
    case "tasks":
      return pathname.startsWith("/intern/aufgaben");
    case "boards":
      return pathname.startsWith("/intern/board") || pathname.startsWith("/intern/card");
    case "roadmaps":
      return pathname.startsWith("/intern/vorhaben");
    case "meetings":
      return pathname.startsWith("/intern/sitzungen");
    case "resolutions":
      return pathname.startsWith("/intern/beschlussregister");
    case "finance":
      return pathname.startsWith("/finanzen");
    case "cashbook":
      return pathname.startsWith("/intern/kassenbuch");
    case "inventory":
      return pathname.startsWith("/intern/inventar");
    case "archive":
      return pathname.startsWith("/archiv");
    case "verify":
      return pathname.startsWith("/intern/datei-pruefen");
    case "templates":
      return pathname.startsWith("/vorlagen");
    case "admin":
      return pathname.startsWith("/admin");
  }
}

export type PaletteEntry = {
  id: string;
  label: string;
  hint: string;
  href: string;
  group: string;
};
