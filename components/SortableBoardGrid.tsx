// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { clsx } from "clsx";
import { ArrowRightLeft, BookOpenText, ChartPie, Columns3, GripVertical, Package, type LucideIcon } from "lucide-react";
import { Icon } from "./ui/Icon";

/** Resource kind derived from the link target (DESIGN.md §6.10). */
function kindIcon(hrefBase: string, item: { isSystemBoard?: boolean }): { icon: LucideIcon; boxClass: string } {
  if (item.isSystemBoard) return { icon: ArrowRightLeft, boxClass: "bg-warning-50 text-warning-700 ring-warning-200/80" };
  if (hrefBase.startsWith("/finanzen")) return { icon: ChartPie, boxClass: "bg-success-50 text-success-700 ring-success-200/80" };
  if (hrefBase.includes("/inventar")) return { icon: Package, boxClass: "bg-warning-50 text-warning-700 ring-warning-200/80" };
  if (hrefBase.includes("/kassenbuch")) return { icon: BookOpenText, boxClass: "bg-brand-50 text-brand-700 ring-brand-200/80" };
  return { icon: Columns3, boxClass: "bg-brand-50 text-brand-700 ring-brand-200/80" };
}

export type BoardCard = {
  id: number;
  name: string;
  description: string | null;
  isOwner: boolean;
  isSystemBoard?: boolean;
};

/** Reiner Karteninhalt (Griff + Link). handleProps werden auf den Griff gelegt. */
function CardContent({
  item,
  hrefBase,
  handleProps,
}: {
  item: BoardCard;
  hrefBase: string;
  handleProps?: React.HTMLAttributes<HTMLButtonElement>;
}) {
  const kind = kindIcon(hrefBase, item);
  return (
    <>
      {/* Ganze Karte klickbar: Link als Overlay über die komplette Box. */}
      <Link
        href={`${hrefBase}${item.id}`}
        aria-label={item.name}
        className="absolute inset-0 rounded-xl focus-visible:shadow-focus focus-visible:outline-none"
      />
      {/* Griff liegt über dem Link (z-10) und bleibt zieh-/klickbar. */}
      <button
        type="button"
        {...handleProps}
        className="absolute right-2.5 top-2.5 z-10 inline-flex h-8 w-8 cursor-grab touch-none items-center justify-center rounded-lg text-disabled opacity-100 transition-opacity duration-fast hover:bg-neutral-100 hover:text-secondary active:cursor-grabbing sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        aria-label="Zum Sortieren ziehen"
        title="Ziehen zum Sortieren"
      >
        <Icon icon={GripVertical} />
      </button>
      <div className="flex items-start gap-3 pr-8">
        <span className={clsx("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset", kind.boxClass)}>
          <Icon icon={kind.icon} size={18} />
        </span>
        <div className="min-w-0">
          <h2 className="break-words text-base font-semibold text-primary transition-colors duration-fast group-hover:text-brand-700">{item.name}</h2>
          {item.description && (
            <p className="mt-1 line-clamp-2 text-small text-muted">
              {item.description}
            </p>
          )}
        </div>
      </div>
      {(item.isSystemBoard || item.isOwner) && <div className="mt-auto flex flex-wrap gap-1.5 pt-3.5">
        {item.isSystemBoard && (
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-warning-50 px-2 text-xs font-medium text-warning-800 ring-1 ring-inset ring-warning-200/80">
            System-Board · Leihvorgänge
          </span>
        )}
        {item.isOwner && (
          <span className="inline-flex h-6 items-center rounded-md bg-brand-50 px-2 text-xs font-medium text-brand-800 ring-1 ring-inset ring-brand-200/80">
            Eigentümer
          </span>
        )}
      </div>}
    </>
  );
}

function SortableCard({
  item,
  hrefBase,
}: {
  item: BoardCard;
  hrefBase: string;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={clsx(
        "card group relative flex h-full flex-col p-5 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md",
        isDragging && "border-2 border-dashed border-brand-300 bg-brand-50/50 shadow-none [&>*]:invisible",
      )}
    >
      <CardContent
        item={item}
        hrefBase={hrefBase}
        handleProps={{ ...attributes, ...listeners }}
      />
    </div>
  );
}

export function SortableBoardGrid({
  boards,
  hrefBase,
  action,
}: {
  boards: BoardCard[];
  hrefBase: string;
  action: (orderedIds: number[]) => Promise<void>;
}) {
  const [items, setItems] = useState<BoardCard[]>(boards);
  const [activeId, setActiveId] = useState<number | null>(null);
  const dragging = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  // Server-Daten übernehmen (neues/entferntes Board) — nicht während eines Drags.
  useEffect(() => {
    if (!dragging.current) setItems(boards);
  }, [boards]);

  function onDragStart(e: DragStartEvent) {
    dragging.current = true;
    setActiveId(Number(e.active.id));
  }

  function onDragEnd(e: DragEndEvent) {
    dragging.current = false;
    setActiveId(null);
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((i) => i.id === Number(active.id));
    const newIndex = items.findIndex((i) => i.id === Number(over.id));
    if (oldIndex < 0 || newIndex < 0) return;
    const next = arrayMove(items, oldIndex, newIndex);
    setItems(next);
    void action(next.map((i) => i.id));
  }

  const activeItem =
    activeId != null ? items.find((i) => i.id === activeId) ?? null : null;

  return (
    <DndContext
      id={`dnd-board-grid-${hrefBase.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`}
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        dragging.current = false;
        setActiveId(null);
      }}
    >
      <SortableContext
        items={items.map((i) => i.id)}
        strategy={rectSortingStrategy}
      >
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {items.map((i) => (
            <SortableCard key={i.id} item={i} hrefBase={hrefBase} />
          ))}
        </div>
      </SortableContext>

      <DragOverlay dropAnimation={null}>
        {activeItem ? (
          <div className="card group relative flex h-full rotate-1 cursor-grabbing flex-col p-4 shadow-md ring-2 ring-brand-400">
            <CardContent item={activeItem} hrefBase={hrefBase} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
