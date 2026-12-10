// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { ElementType, ReactNode } from "react";
import { clsx } from "clsx";

/** Card building blocks (DESIGN.md §6.4). `.card` stays the base class. */
export function Card({
  as: Tag = "section",
  tone,
  className,
  children,
  id,
  ...rest
}: {
  as?: ElementType;
  tone?: "danger" | "locked";
  className?: string;
  children: ReactNode;
  id?: string;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <Tag
      id={id}
      className={clsx("card", tone === "danger" && "border-danger-200", tone === "locked" && "border-locked-200", className)}
      {...rest}
    >
      {children}
    </Tag>
  );
}

export function CardHeader({
  title,
  description,
  actions,
  level = 2,
  tone,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  level?: 2 | 3;
  tone?: "danger";
  className?: string;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className={clsx("flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pb-3 pt-5", className)}>
      <div className="min-w-0">
        <Heading className={clsx(level === 2 ? "text-lg" : "text-base", "font-semibold", tone === "danger" ? "text-danger-800" : "text-primary")}>
          {title}
        </Heading>
        {description && <div className="mt-0.5 text-small text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx("px-5 pb-5", className)}>{children}</div>;
}

export function CardFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={clsx("flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-subtle bg-neutral-50/75 px-5 py-3.5", className)}>
      {children}
    </div>
  );
}
