// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import {
  Archive,
  BookOpenText,
  CalendarDays,
  ChartPie,
  House,
  LayoutTemplate,
  Landmark,
  ListChecks,
  Milestone,
  Package,
  FileSearch,
  ShieldCheck,
  SquareKanban,
  type LucideIcon,
} from "lucide-react";
import { Icon, type IconSize } from "@/components/ui/Icon";
import type { NavKey } from "./nav-items";

export const NAV_ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  tasks: ListChecks,
  boards: SquareKanban,
  roadmaps: Milestone,
  meetings: CalendarDays,
  resolutions: Landmark,
  finance: ChartPie,
  cashbook: BookOpenText,
  inventory: Package,
  archive: Archive,
  verify: FileSearch,
  templates: LayoutTemplate,
  admin: ShieldCheck,
};

export function NavIcon({ navKey, size = 18, className }: { navKey: NavKey; size?: IconSize; className?: string }) {
  return <Icon icon={NAV_ICONS[navKey]} size={size} className={className} />;
}
