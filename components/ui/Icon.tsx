// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import type { LucideIcon, LucideProps } from "lucide-react";

/** Icon sizes from DESIGN.md §3.10: inline/buttons 16, navigation 18, panel headers 20, empty states 24. */
export type IconSize = 12 | 14 | 16 | 18 | 20 | 22 | 24 | 32;

/**
 * Single entry point for icons (lucide-react, ISC licence). Applies the shared
 * stroke width and hides the icon from assistive technology unless a label is
 * given — icons next to visible text are decorative.
 */
export function Icon({
  icon: Glyph,
  size = 16,
  label,
  className,
  ...props
}: Omit<LucideProps, "size" | "ref"> & { icon: LucideIcon; size?: IconSize; label?: string }) {
  return (
    <Glyph
      size={size}
      strokeWidth={1.75}
      className={className ? `shrink-0 ${className}` : "shrink-0"}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      focusable={false}
      {...props}
    />
  );
}
