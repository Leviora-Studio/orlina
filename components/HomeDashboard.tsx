// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, LayoutDashboard, SlidersHorizontal } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { saveTaskPrefsAction } from "@/app/intern/aufgaben/actions";
import { HOME_SECTIONS, type HomePref, type HomeSectionKey } from "@/lib/home-dashboard";

function SortableHomeSection({ sectionKey, label, checked, onToggle }: {
  sectionKey: HomeSectionKey; label: string; checked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sectionKey });
  return <div ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`flex items-center gap-2 rounded-lg border bg-surface px-2 py-1.5 ${isDragging ? "z-10 border-brand-300 shadow-md ring-2 ring-brand-400" : "border-subtle"}`}>
    <button type="button" {...attributes} {...listeners} className="inline-flex h-8 w-8 cursor-grab touch-none items-center justify-center rounded-md text-disabled hover:bg-neutral-100 hover:text-secondary active:cursor-grabbing" aria-label={`${label} verschieben`} title="Ziehen zum Sortieren"><Icon icon={GripVertical} /></button>
    <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-primary"><input type="checkbox" checked={checked} onChange={event => onToggle(event.target.checked)} className="h-4 w-4" /><span>{label}</span></label>
  </div>;
}

/**
 * Startseite mit frei wähl- und sortierbaren Abschnitten.
 * Ein-/Ausblenden und Sortieren wirken sofort (Client-State) und werden im Hintergrund
 * gespeichert (atomarer JSONB-Merge → stört die Aufgaben-Settings nicht).
 */
export function HomeDashboard({
  home: initial,
  today,
  sections,
}: {
  home: HomePref;
  /** „Heute“-Panel direkt unter der Seitenüberschrift. */
  today?: ReactNode;
  /**
   * Inhalte je Abschnitt. Fehlende Abschnitte sind für diese Person nicht
   * verfügbar (z. B. kein Kassenbuch freigegeben) und erscheinen weder auf der
   * Startseite noch unter „Startseite anpassen“; die gespeicherte Auswahl bleibt.
   */
  sections: Partial<Record<HomeSectionKey, ReactNode>>;
}) {
  const [home, setHome] = useState<HomePref>(initial);
  const [showSettings, setShowSettings] = useState(false);
  const first = useRef(true);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      saveTaskPrefsAction({ home }).catch(() => {});
    }, 500);
    return () => clearTimeout(t);
  }, [home]);

  const available = home.order.filter(key => key in sections);
  const noneVisible = available.every(key => !home[key]);
  function dragEnd(event: DragEndEvent) {
    if (!event.over || event.active.id === event.over.id) return;
    setHome(current => {
      const from = current.order.indexOf(event.active.id as HomeSectionKey); const to = current.order.indexOf(event.over!.id as HomeSectionKey);
      return from < 0 || to < 0 ? current : { ...current, order: arrayMove(current.order, from, to) };
    });
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-subtle pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-primary">Startseite</h1>
          <p className="mt-1 text-sm text-secondary">Deine Aufgaben und Arbeitsbereiche im Überblick.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowSettings((v) => !v)}
          aria-expanded={showSettings}
          className="btn-secondary"
        >
          <Icon icon={SlidersHorizontal} />
          Startseite anpassen
        </button>
      </div>

      {today}

      {showSettings && (
        <div className="card max-w-xl animate-pop-in p-4">
          <p className="mb-3 text-small text-secondary">
            Wähle die sichtbaren Bereiche und lege ihre Reihenfolge fest.
          </p>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={dragEnd}>
            <SortableContext items={available} strategy={verticalListSortingStrategy}>
              <div className="space-y-2">
                {available.map(key => {
                  const section = HOME_SECTIONS.find(item => item.key === key)!;
                  return <SortableHomeSection key={key} sectionKey={key} label={section.label} checked={home[key]} onToggle={checked => setHome(current => ({ ...current, [key]: checked }))} />;
                })}
              </div>
            </SortableContext>
          </DndContext>
        </div>
      )}

      {available.map(key => home[key] && <section key={key} data-home-section={key}>{sections[key]}</section>)}

      {noneVisible && (
        <div className="card">
          <EmptyState
            icon={LayoutDashboard}
            title="Keine Bereiche ausgewählt"
            description={'Über „Startseite anpassen" wieder einblenden.'}
          />
        </div>
      )}
    </div>
  );
}
