// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

/** Shared by the server shell (reads the cookie) and the client sidebar (writes it). */
export type SidebarMode = "auto" | "expanded" | "collapsed";
export const SIDEBAR_COOKIE = "orlina_sidebar";

/** "auto" = no stored choice: icon rail below xl, expanded from xl (pure CSS, no flash). */
export function parseSidebarMode(value: string | undefined): SidebarMode {
  return value === "expanded" || value === "collapsed" ? value : "auto";
}
