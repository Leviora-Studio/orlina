// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";
import { ChevronsUpDown, LogOut, PanelLeftClose, PanelLeftOpen, Plug, UserRound } from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { Icon } from "@/components/ui/Icon";
import { logoutAction } from "@/lib/auth/actions";
import { NavIcon } from "./NavIcon";
import { isNavActive, navGroups, type NavContext } from "./nav-items";
import { SIDEBAR_COOKIE, type SidebarMode } from "./sidebar-mode";

const WIDE = "(min-width: 1280px)";

type Tip = { text: string; top: number };

/**
 * Desktop navigation (md+), DESIGN.md §4.1: a sticky sidebar with logo, quick
 * search, the grouped areas and the account menu. It collapses to a 56 px icon
 * rail with tooltips; the choice is kept in a cookie so the server renders the
 * right width. Labels stay in the accessibility tree in both states.
 */
export function Sidebar({
  context,
  displayName,
  avatarSrc,
  initialMode,
  search,
}: {
  context: NavContext;
  displayName: string;
  avatarSrc: string | null;
  initialMode: SidebarMode;
  search: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const [mode, setMode] = useState<SidebarMode>(initialMode);
  const [tip, setTip] = useState<Tip | null>(null);

  const collapsedNow = () => mode === "collapsed" || (mode === "auto" && !window.matchMedia(WIDE).matches);

  useEffect(() => setTip(null), [pathname]);

  function toggle() {
    const next = collapsedNow() ? "expanded" : "collapsed";
    setMode(next);
    setTip(null);
    document.cookie = `${SIDEBAR_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  }

  function showTip(target: EventTarget | null, keyboard = false) {
    const element = target instanceof Element ? target.closest<HTMLElement>("[data-sidebar-tip]") : null;
    // No tooltip while the element's own menu is open, or for pointer-focus.
    if (!element || !collapsedNow() || element.getAttribute("aria-expanded") === "true" || (keyboard && !element.matches(":focus-visible"))) return setTip(null);
    const rect = element.getBoundingClientRect();
    setTip({ text: element.dataset.sidebarTip ?? "", top: rect.top + rect.height / 2 });
  }

  return (
    <aside
      data-sidebar={mode}
      className="app-sidebar sticky top-0 z-sidebar hidden h-screen shrink-0 flex-col overflow-hidden border-r border-subtle bg-surface md:flex"
      onPointerOver={(event) => showTip(event.target)}
      onPointerLeave={() => setTip(null)}
      onPointerDown={() => setTip(null)}
      onFocus={(event) => showTip(event.target, true)}
      onBlur={() => setTip(null)}
    >
      <div className="flex h-14 shrink-0 items-center px-2">
        <Link
          href="/intern"
          data-sidebar-tip="Orlina"
          className="flex h-10 min-w-0 items-center gap-1.5 rounded-md px-1 focus-visible:shadow-focus focus-visible:outline-none"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/orlina-mark.svg" alt="" className="h-8 w-8 shrink-0" />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/orlina-wordmark.svg" alt="Orlina" className="sb-label h-[26px] w-auto" />
        </Link>
      </div>

      <div className="shrink-0 px-2 pb-2">{search}</div>

      <nav aria-label="Hauptnavigation" className="scrollbar-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2 pb-3">
        {navGroups(context).map((group, index) => (
          <div key={group.label ?? "start"} className={index ? "mt-3" : undefined}>
            {group.label && (
              <>
                <div className="sb-expanded-only truncate px-2.5 pb-1 text-xs font-medium text-muted">{group.label}</div>
                <div className="sb-collapsed-only mx-2.5 mb-3 h-px bg-neutral-150" aria-hidden />
              </>
            )}
            <ul>
              {group.items.map((item) => {
                const active = isNavActive(item.key, pathname);
                return (
                  <li key={item.key}>
                    {/* The link covers the full row incl. the 1 px spacing above and below, so the
                        cursor never crosses a non-clickable gap between entries (no arrow/hand flicker). */}
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      data-sidebar-tip={item.label}
                      className="group block py-px focus-visible:outline-none"
                    >
                      <span
                        className={clsx(
                          "flex h-9 items-center gap-3 whitespace-nowrap rounded-md px-[11px] text-sm font-medium transition-colors duration-fast group-focus-visible:shadow-focus",
                          active ? "bg-selected text-brand-700" : "text-neutral-700 group-hover:bg-neutral-100 group-hover:text-primary",
                        )}
                      >
                        <NavIcon navKey={item.key} size={18} className={active ? "text-brand-600" : "text-muted"} />
                        <span className="sb-label truncate">{item.label}</span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="shrink-0 border-t border-subtle p-2">
        <button
          type="button"
          onClick={toggle}
          data-sidebar-tip="Seitenleiste ausklappen"
          className="flex h-9 w-full items-center gap-3 whitespace-nowrap rounded-md px-[11px] text-sm font-medium text-secondary transition-colors duration-fast hover:bg-neutral-100 hover:text-primary focus-visible:shadow-focus focus-visible:outline-none"
        >
          <span className="sb-collapsed-only flex items-center">
            <Icon icon={PanelLeftOpen} size={18} className="text-muted" />
            <span className="sr-only">Seitenleiste ausklappen</span>
          </span>
          <span className="sb-expanded-only flex min-w-0 items-center gap-3">
            <Icon icon={PanelLeftClose} size={18} className="text-muted" />
            <span className="truncate">Einklappen</span>
          </span>
        </button>
        <AccountMenu displayName={displayName} avatarSrc={avatarSrc} collapsedNow={collapsedNow} />
      </div>

      {tip && (
        <div
          role="tooltip"
          className="pointer-events-none fixed left-[calc(3.5rem+0.375rem)] z-popover -translate-y-1/2 whitespace-nowrap rounded-md bg-neutral-900 px-2 py-1 text-xs font-medium text-white shadow-lg"
          style={{ top: tip.top }}
        >
          {tip.text}
        </div>
      )}
    </aside>
  );
}

function AccountMenu({
  displayName,
  avatarSrc,
  collapsedNow,
}: {
  displayName: string;
  avatarSrc: string | null;
  collapsedNow: () => boolean;
}) {
  const pathname = usePathname();
  const [position, setPosition] = useState<{ left: number; bottom: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const open = position !== null;

  useEffect(() => setPosition(null), [pathname]);

  useEffect(() => {
    if (!open) return;
    const close = () => setPosition(null);
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !buttonRef.current?.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  function toggle() {
    if (open) return setPosition(null);
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Rail: open to the right of the avatar; expanded: open above the button.
    setPosition(collapsedNow() ? { left: rect.right + 8, bottom: window.innerHeight - rect.bottom } : { left: rect.left, bottom: window.innerHeight - rect.top + 6 });
  }

  const item = "flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm";
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Konto: ${displayName}`}
        data-sidebar-tip={displayName}
        className="flex h-10 w-full items-center gap-2.5 whitespace-nowrap rounded-md px-1.5 text-left text-sm font-medium text-neutral-700 transition-colors duration-fast hover:bg-neutral-100 hover:text-primary focus-visible:shadow-focus focus-visible:outline-none"
      >
        <Avatar username={displayName} src={avatarSrc} size={28} />
        <span className="sb-expanded-only min-w-0 flex-1 truncate">{displayName}</span>
        <Icon icon={ChevronsUpDown} size={14} className="sb-expanded-only text-muted" />
      </button>
      {position && (
        <div
          ref={menuRef}
          role="menu"
          className="fixed z-popover w-56 animate-fade-in rounded-xl border border-subtle bg-surface p-1 shadow-lg"
          style={{ left: position.left, bottom: position.bottom }}
        >
          <div className="truncate px-2.5 pb-1.5 pt-1 text-xs text-muted">{displayName}</div>
          <Link role="menuitem" href="/intern/konto" className={`${item} text-primary hover:bg-neutral-100`}>
            <Icon icon={UserRound} className="text-muted" />
            Mein Konto
          </Link>
          <Link role="menuitem" href="/intern/konto/verbindungen" className={`${item} text-primary hover:bg-neutral-100`}>
            <Icon icon={Plug} className="text-muted" />
            Verbindungen
          </Link>
          <div className="my-1 h-px bg-neutral-150" />
          <form action={logoutAction}>
            <button role="menuitem" type="submit" className={`${item} w-full text-left text-danger-700 hover:bg-danger-50`}>
              <Icon icon={LogOut} />
              Abmelden
            </button>
          </form>
        </div>
      )}
    </>
  );
}
