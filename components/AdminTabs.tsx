// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { clsx } from "clsx";

const groups: { label: string; items: { href: string; label: string; exact?: boolean }[] }[] = [
  { label: "Überblick", items: [{ href: "/admin", label: "Übersicht", exact: true }] },
  {
    label: "Personen",
    items: [
      { href: "/admin/users", label: "Nutzer" },
      { href: "/admin/groups", label: "Gruppen" },
    ],
  },
  {
    label: "Haushaltsjahre",
    items: [
      { href: "/admin/jahre", label: "Jahre-Übersicht" },
      { href: "/admin/archiv", label: "Archiv-Freigaben" },
    ],
  },
  {
    label: "Boards & Ressourcen",
    items: [
      { href: "/admin/boards", label: "Boards" },
      { href: "/admin/antragsboards", label: "Antragsboards" },
      { href: "/admin/finanzboards", label: "Finanzboards" },
      { href: "/admin/kassenbuecher", label: "Kassenbücher" },
      { href: "/admin/inventar", label: "Inventar" },
      { href: "/admin/beschlussregister", label: "Beschlussregister" },
    ],
  },
  {
    label: "Öffentliche Formulare",
    items: [
      { href: "/admin/formular", label: "Antragsformular" },
      { href: "/admin/standorte", label: "Standorte" },
      { href: "/admin/finanzantraege-formular", label: "Finanzanträge-Formular" },
      { href: "/admin/umfragen", label: "Umfragen" },
      { href: "/admin/empfangsbestaetigung", label: "Empfangsbestätigungen" },
      { href: "/admin/siegel", label: "Antragssiegel" },
    ],
  },
  {
    label: "Stammdaten",
    items: [
      { href: "/admin/priorities", label: "Priorität" },
      { href: "/admin/accounts", label: "Konten" },
    ],
  },
  {
    label: "System",
    items: [
      { href: "/admin/email", label: "E-Mail / SMTP" },
      { href: "/admin/papierkorb", label: "Papierkorb" },
    ],
  },
];

/**
 * Grouped admin section navigation (DESIGN.md §4.3). Desktop: sticky side
 * column. Mobile: horizontally scrollable chips.
 */
export function AdminTabs() {
  const pathname = usePathname() ?? "";
  const isActive = (item: { href: string; exact?: boolean }) => (item.exact ? pathname === item.href : pathname.startsWith(item.href));
  return (
    <nav aria-label="Admin-Bereiche" className="lg:sticky lg:top-7">
      <div className="scrollbar-none -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:hidden">
        {groups.flatMap((group) => group.items).map((item) => {
          const active = isActive(item);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "inline-flex h-8 shrink-0 items-center rounded-lg border px-3 text-small font-medium transition-colors duration-fast",
                active
                  ? "border-chrome-bg bg-chrome-bg text-white shadow-xs"
                  : "border-subtle bg-surface text-neutral-700 hover:border-strong",
              )}
            >
              {item.label}
            </Link>
          );
        })}
      </div>
      <div className="hidden space-y-4 rounded-xl border border-subtle bg-surface p-3 shadow-xs lg:block">
        {groups.map((group) => (
          <div key={group.label}>
            <div className="mb-1 px-2.5 text-2xs font-semibold uppercase tracking-[0.06em] text-muted">{group.label}</div>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active = isActive(item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "relative flex h-8 items-center rounded-lg px-2.5 text-sm transition-colors duration-fast",
                        active
                          ? "bg-selected font-semibold text-brand-800 before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-[3px] before:rounded-r-full before:bg-brand-600"
                          : "font-medium text-neutral-700 hover:bg-neutral-50 hover:text-primary",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
