// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { GripVertical } from "lucide-react";
import { startTransition, useActionState, useState } from "react";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  CARD_FIELD_LABELS,
  type CardFieldKey,
} from "@/lib/constants";
import {
  setCardFieldsAction,
  type State,
} from "@/app/intern/board/[id]/einstellungen/actions";

function FieldRow({
  fieldKey,
  checked,
  onToggle,
  locked,
}: {
  fieldKey: string;
  checked: boolean;
  onToggle: () => void;
  locked: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: fieldKey });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 ${
        isDragging ? "opacity-60 ring-2 ring-brand-400" : ""
      }`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        className="cursor-grab touch-none px-1 text-muted hover:text-slate-600 active:cursor-grabbing"
        aria-label="Zum Sortieren ziehen"
        title="Ziehen zum Sortieren"
      >
        <Icon icon={GripVertical} />
      </button>
      <label className="flex flex-1 items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={checked}
          disabled={locked}
          onChange={onToggle}
          className="switch"
        />
        {CARD_FIELD_LABELS[fieldKey as CardFieldKey]}
        {locked && <span className="text-xs text-slate-500">(Pflichtfeld)</span>}
      </label>
    </div>
  );
}

export function CardFieldsForm({
  boardId,
  visibility,
  fieldOrder,
  requiredFields = [],
  fixedAttachmentFields = [],
}: {
  boardId: number;
  visibility: Record<string, boolean>;
  fieldOrder: string[];
  requiredFields?: readonly string[];
  fixedAttachmentFields?: readonly string[];
}) {
  const [state, dispatch, pending] = useActionState(
    setCardFieldsAction.bind(null, boardId),
    {} as State,
  );
  const [order, setOrder] = useState<string[]>(fieldOrder);

  // Sichtbarkeit aller (ab-)wählbaren Felder als kontrollierter Zustand.
  const allKeys = [...fieldOrder, "other_pdfs"];
  const [checked, setChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(allKeys.map((k) => [k, requiredFields.includes(k) || (visibility[k] ?? true)])),
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const toggle = (key: string) =>
    !requiredFields.includes(key) && setChecked((prev) => ({ ...prev, [key]: !prev[key] }));
  const setAll = (value: boolean) =>
    setChecked((prev) => {
      const next: Record<string, boolean> = {};
      for (const k of Object.keys(prev)) next[k] = requiredFields.includes(k) || value;
      return next;
    });

  function onDragEnd(e: DragEndEvent) {
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    setOrder((prev) => {
      const oldI = prev.indexOf(String(active.id));
      const newI = prev.indexOf(String(over.id));
      if (oldI < 0 || newI < 0) return prev;
      return arrayMove(prev, oldI, newI);
    });
  }

  // FormData aus dem Zustand bauen und Action direkt dispatchen — KEIN natives
  // Form-Submit, damit React 19 die kontrollierten Checkboxen nicht zurücksetzt.
  function save() {
    const fd = new FormData();
    fd.set("order", order.join(","));
    for (const key of Object.keys(checked)) {
      if (requiredFields.includes(key) || checked[key]) fd.set(`field_${key}`, "on");
    }
    startTransition(() => dispatch(fd));
  }

  return (
    <div className="space-y-5">
      {requiredFields.some(key=>visibility[key]!==true)&&<p role="alert" className="rounded-lg border border-warning-200 bg-warning-50 px-4 py-3 text-sm text-warning-800">Folgende Pflichtfelder sind noch nicht aktiv: {requiredFields.filter(key=>visibility[key]!==true).map(key=>CARD_FIELD_LABELS[key as CardFieldKey]??key).join(", ")}. Bitte diese Einstellungen speichern, um sie zu aktivieren.</p>}
      {requiredFields.length > 0 && <p className="text-sm text-slate-500">Pflichtfelder können nicht deaktiviert werden: Auf Antragsboards füllt der eingereichte Antrag sie aus; sonst bleiben sie aktiv, solange das Board einem Standort, einer Umfrage oder einem Inventar zugeordnet ist.</p>}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setAll(true)}
          className="btn-secondary btn-sm"
        >
          Alle auswählen
        </button>
        <button
          type="button"
          onClick={() => setAll(false)}
          className="btn-secondary btn-sm"
        >
          Alle abwählen
        </button>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">
          Felder (zum Sortieren ziehen)
        </p>
        <DndContext
          id="dnd-card-fields"
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={onDragEnd}
        >
          <SortableContext items={order} strategy={verticalListSortingStrategy}>
            <div className="space-y-1">
              {order.map((key) => (
                <FieldRow
                  key={key}
                  fieldKey={key}
                  checked={requiredFields.includes(key) || (checked[key] ?? true)}
                  locked={requiredFields.includes(key)}
                  onToggle={() => toggle(key)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>

      <div>
        <p className="mb-2 text-sm font-medium text-slate-700">Dateien</p>
        <p className="mb-3 text-sm text-slate-500">{fixedAttachmentFields.length ? `Feste Anhangsbereiche: ${fixedAttachmentFields.map(key=>CARD_FIELD_LABELS[key as CardFieldKey]??key).join(", ")}. Diese Auswahl bleibt erhalten.` : "Dieses Board hat keine besonderen Anhangsbereiche."} Nur allgemeine Dateien können hier ein- oder ausgeschaltet werden.</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {(["other_pdfs"] as const).map((key) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={requiredFields.includes(key) || (checked[key] ?? true)}
                disabled={requiredFields.includes(key)}
                onChange={() => toggle(key)}
                className="h-4 w-4"
              />
              {CARD_FIELD_LABELS[key]}
            </label>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="btn-primary"
        >
          Kartenfelder speichern
        </button>
        {state.success && (
          <span className="text-sm text-green-600">{state.success}</span>
        )}
      </div>
      {state.error && <p role="alert" className="text-sm text-red-600">{state.error}</p>}
      <p className="text-xs text-slate-500">
        Titel, Erstellungszeitpunkt und Letzte Änderung sind immer sichtbar.
        Aktivierte Felder dürfen leer bleiben. Auf der Karte stehen jeweils zwei
        Felder nebeneinander (auf Handys einspaltig).
      </p>
    </div>
  );
}
