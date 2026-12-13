// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { SettingsNav, type SettingsNavGroup } from "./SettingsNav";

/**
 * Einstellungsrahmen mit automatisch erzeugter Abschnittsnavigation
 * (DESIGN.md §5.4). Liest die gerenderten Bereiche (`data-settings-section`)
 * aus, damit Rechte-Bedingungen der Seite nicht doppelt gepflegt werden.
 * Aktualisiert sich bei Live-Refresh-Änderungen.
 */
export function AutoSettingsLayout({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const [groups, setGroups] = useState<SettingsNavGroup[]>([]);
  // Vor dem ersten Zeichnen lesen: Die Navigation erscheint bei Client-Navigation ohne Nachrücken.
  useLayoutEffect(() => {
    const element = content.current;
    if (!element) return;
    const read = () => {
      const next: SettingsNavGroup[] = [];
      for (const section of element.querySelectorAll<HTMLElement>("[data-settings-section]")) {
        if (!section.id) continue;
        const groupLabel = section.dataset.settingsGroup || "Bereiche";
        let group = next.find((entry) => entry.label === groupLabel);
        if (!group) next.push((group = { label: groupLabel, items: [] }));
        group.items.push({ id: section.id, label: section.dataset.settingsSection!, hint: section.dataset.settingsHint, warn: section.dataset.settingsWarn === "true" });
      }
      setGroups((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-settings-hint", "data-settings-warn"] });
    return () => observer.disconnect();
  }, []);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[13.75rem_minmax(0,1fr)] lg:gap-8">
      {/* Die Spalte ist von Anfang an reserviert: Der Inhalt steht schon im Server-HTML an seiner endgültigen Stelle und rückt nicht nach, wenn die Navigation erscheint. */}
      <SettingsNav groups={groups} reserve />
      <div ref={content} className="min-w-0 max-w-3xl space-y-4 lg:col-start-2 lg:row-start-1">{children}</div>
    </div>
  );
}
