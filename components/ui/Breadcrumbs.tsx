// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { Icon } from "./Icon";

export type Crumb = { label: string; href?: string };

/** Breadcrumb trail (DESIGN.md §4.1). On mobile only the parent is shown as back link. */
export function Breadcrumbs({ items, className }: { items: Crumb[]; className?: string }) {
  const parent = [...items].reverse().find((item) => item.href);
  return (
    <nav aria-label="Brotkrumen" className={className}>
      {parent && (
        <Link
          href={parent.href!}
          className="inline-flex items-center gap-1.5 text-small font-medium text-link hover:text-link-hover sm:hidden"
        >
          <Icon icon={ArrowLeft} size={14} />
          {parent.label}
        </Link>
      )}
      <ol className="hidden flex-wrap items-center gap-1 text-small text-muted sm:flex">
        {items.map((item, index) => {
          const last = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1">
              {item.href && !last ? (
                <Link href={item.href} className="max-w-[16rem] truncate rounded text-link hover:text-link-hover hover:underline">
                  {item.label}
                </Link>
              ) : (
                <span className={last ? "max-w-[20rem] truncate font-medium text-primary" : "max-w-[16rem] truncate"} aria-current={last ? "page" : undefined}>
                  {item.label}
                </span>
              )}
              {!last && <Icon icon={ChevronRight} size={14} className="text-disabled" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
