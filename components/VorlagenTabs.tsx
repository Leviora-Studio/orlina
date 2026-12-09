// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { NavTabs } from "./ui/NavTabs";

const tabs = [
  { href: "/vorlagen/boards", label: "Boardvorlagen" },
  { href: "/vorlagen/finanzen", label: "Finanzvorlagen" },
  { href: "/vorlagen/sitzungsbereiche", label: "Sitzungsbereichsvorlagen" },
];

export function VorlagenTabs() {
  return <NavTabs tabs={tabs} label="Vorlagenarten" />;
}
