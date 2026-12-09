// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Icon } from "./Icon";

/** Parent link above a page title (DESIGN.md §4.1, replaces "← …" text links). */
export function BackLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={`mb-2 inline-flex max-w-full items-center gap-1.5 text-small font-medium text-link transition-colors duration-fast hover:text-link-hover ${className ?? ""}`}
    >
      <Icon icon={ArrowLeft} size={14} />
      <span className="min-w-0 truncate">{children}</span>
    </Link>
  );
}
