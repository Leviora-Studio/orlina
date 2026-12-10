// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import { ChevronRight, Ellipsis, LogOut } from "lucide-react";
import { Avatar } from "./Avatar";
import { Icon } from "./ui/Icon";
import { logoutAction } from "@/lib/auth/actions";
import { NavIcon } from "./shell/NavIcon";
import { isNavActive, navGroups, type NavKey, type NavRole } from "./shell/nav-items";

/**
 * Mobile-App-Navigation (< md): feste untere Tab-Leiste statt der Desktop-
 * Seitenleiste — gibt der App auf dem Handy ein natives Gefühl. Auf Desktop
 * komplett ausgeblendet (`md:hidden`). DESIGN.md §4.2.
 */

const TABS: { key: NavKey; href: string; label: string }[] = [
  { key: "home", href: "/intern", label: "Start" },
  { key: "tasks", href: "/intern/aufgaben", label: "Aufgaben" },
  { key: "boards", href: "/intern/boards", label: "Boards" },
  { key: "finance", href: "/finanzen", label: "Finanzen" },
];

export function BottomNav({
  role,
  hasCashbook = false,
  hasFinance = false,
  hasArchive = false,
  displayName,
  avatarSrc,
}: {
  role: NavRole;
  hasCashbook?: boolean;
  hasFinance?: boolean;
  hasArchive?: boolean;
  displayName: string;
  avatarSrc: string | null;
}) {
  const pathname = usePathname() ?? "";
  const [moreOpen, setMoreOpen] = useState(false);

  // Bei offener Bildschirmtastatur die feste Leiste ausblenden — sonst schiebt
  // iOS sie über die Tastatur nach oben. Erkannt über die VisualViewport-Höhe
  // (die URL-Leiste < 150px löst nicht aus; in der Standalone-PWA gibt es sie
  // ohnehin nicht).
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => setKeyboardOpen(window.innerHeight - vv.height > 150);
    vv.addEventListener("resize", onResize);
    onResize();
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  // Bei jedem Seitenwechsel das „Mehr"-Sheet schließen.
  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  // Escape schließt das Sheet.
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [moreOpen]);

  const tabKeys = new Set(TABS.map((tab) => tab.key));
  const moreGroups = navGroups({ role, hasCashbook, hasFinance, hasArchive })
    .map((group) => ({ ...group, items: group.items.filter((item) => !tabKeys.has(item.key)) }))
    .filter((group) => group.items.length > 0);
  const moreActive =
    moreGroups.some((group) => group.items.some((item) => isNavActive(item.key, pathname))) ||
    pathname.startsWith("/intern/konto");

  const tabClass = (active: boolean) =>
    clsx(
      "relative flex flex-1 flex-col items-center gap-1 pb-2 pt-2 text-2xs font-semibold transition-colors duration-fast",
      active ? "text-brand-700" : "text-muted hover:text-primary",
    );

  return (
    <div className="md:hidden">
      {/* „Mehr"-Sheet */}
      {moreOpen && (
        <div className="fixed inset-0 z-modal" onClick={() => setMoreOpen(false)} role="presentation">
          <div className="absolute inset-0 animate-fade-in bg-overlay backdrop-blur-[2px]" />
          <div
            role="dialog"
            aria-label="Weitere Bereiche"
            className="absolute inset-x-0 bottom-0 max-h-[85vh] animate-sheet-in overflow-y-auto rounded-t-2xl border-t border-subtle bg-surface pb-[calc(0.75rem_+_env(safe-area-inset-bottom))] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center pb-1.5 pt-3" aria-hidden>
              <span className="h-1 w-10 rounded-full bg-neutral-300" />
            </div>
            <Link href="/intern/konto" className="mx-3 mt-1 flex items-center gap-3 rounded-xl border border-subtle bg-neutral-50/70 px-3.5 py-3 transition-colors hover:bg-neutral-50">
              <Avatar username={displayName} src={avatarSrc} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-primary">{displayName}</div>
                <div className="text-xs text-muted">Konto & Profil</div>
              </div>
              <Icon icon={ChevronRight} className="text-disabled" />
            </Link>
            {moreGroups.map((group) => (
              <div key={group.label ?? "root"} className="mt-3 border-t border-subtle px-3 pt-2.5">
                {group.label && (
                  <div className="px-3 pb-1 pt-0.5 text-2xs font-semibold uppercase tracking-[0.06em] text-muted">
                    {group.label}
                  </div>
                )}
                {group.items.map((item) => {
                  const active = isNavActive(item.key, pathname);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "flex h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors",
                        active ? "bg-selected font-semibold text-brand-800" : "text-primary hover:bg-neutral-50",
                      )}
                    >
                      <NavIcon navKey={item.key} size={20} className={active ? "text-brand-600" : "text-muted"} />
                      {item.label}
                    </Link>
                  );
                })}
              </div>
            ))}
            <form action={logoutAction} className="mt-3 border-t border-subtle px-3 pt-2.5">
              <button
                type="submit"
                className="flex h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-danger-700 hover:bg-danger-50"
              >
                <Icon icon={LogOut} size={20} />
                Abmelden
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Tab-Leiste — bei offener Tastatur ausgeblendet (s. keyboardOpen). */}
      <nav
        aria-label="Hauptnavigation"
        className={clsx(
          "fixed inset-x-0 bottom-0 z-sidebar border-t border-subtle bg-surface/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_24px_rgba(14,26,48,0.08)] backdrop-blur-md",
          keyboardOpen && "hidden",
        )}
      >
        <div className="flex px-1">
          {TABS.filter((tab) => hasFinance || tab.key !== "finance").map((tab) => {
            const active = isNavActive(tab.key, pathname);
            return (
              <Link key={tab.href} href={tab.href} aria-current={active ? "page" : undefined} className={tabClass(active)}>
                {active && <span className="absolute top-0 h-[3px] w-7 rounded-b-full bg-brand-600" aria-hidden />}
                <span className={clsx("flex h-7 w-12 items-center justify-center rounded-full transition-colors", active && "bg-selected")}>
                  <NavIcon navKey={tab.key} size={20} />
                </span>
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            aria-label="Mehr"
            aria-expanded={moreOpen}
            className={tabClass(moreActive || moreOpen)}
          >
            {(moreActive || moreOpen) && <span className="absolute top-0 h-[3px] w-7 rounded-b-full bg-brand-600" aria-hidden />}
            <span className={clsx("flex h-7 w-12 items-center justify-center rounded-full transition-colors", (moreActive || moreOpen) && "bg-selected")}>
              <Icon icon={Ellipsis} size={20} />
            </span>
            <span>Mehr</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
