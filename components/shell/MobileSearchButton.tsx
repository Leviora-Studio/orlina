// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Search } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { OPEN_SEARCH_EVENT } from "./CommandPalette";

/** Search in the mobile header; opens the one palette instance rendered by the sidebar. */
export function MobileSearchButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT))}
      aria-label="Suchen"
      title="Suchen"
      className="flex h-10 w-10 items-center justify-center rounded-lg text-[#CBD6EA] transition-colors duration-fast hover:bg-white/10 hover:text-white focus-visible:shadow-focus focus-visible:outline-none"
    >
      <Icon icon={Search} size={20} />
    </button>
  );
}
