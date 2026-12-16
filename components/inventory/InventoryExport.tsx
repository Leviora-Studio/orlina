// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { useState } from "react";
import { Select } from "@/components/Select";

const SORT_OPTIONS: { value: string; label: string; field: string | null }[] = [
  { value: "name", label: "Sortierung: Bezeichnung", field: null },
  { value: "number", label: "Sortierung: Inventarnummer", field: "number" },
  { value: "category", label: "Sortierung: Kategorie", field: "category" },
  { value: "location", label: "Sortierung: Standort", field: "location" },
  { value: "price", label: "Sortierung: Einzelpreis (absteigend)", field: "price" },
  { value: "purchase_date", label: "Sortierung: Kaufdatum", field: "purchase_date" },
  { value: "condition", label: "Sortierung: Zustand", field: "condition" },
];

/** Export der Inventarliste als CSV, mit wählbarer Sortierung (nur aktivierte Felder). */
export function InventoryExport({ boardId, visibleFields }: { boardId: number; visibleFields: string[] }) {
  const [sort, setSort] = useState("name");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        className="w-full sm:w-64"
        value={sort}
        onChange={setSort}
        options={SORT_OPTIONS.filter((o) => o.field == null || visibleFields.includes(o.field)).map(({ value, label }) => ({ value, label }))}
      />
      <a
        href={`/api/inventory/board/${boardId}/export?sort=${sort}`}
        className="btn-secondary shrink-0 max-sm:grow"
      >
        Export (CSV)
      </a>
    </div>
  );
}
