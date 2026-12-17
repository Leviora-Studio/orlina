// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { ChevronRight, Package, Search, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Fragment, memo, useCallback, useDeferredValue, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { InventoryItemView } from "@/lib/inventory-items";
import type { DisplayAvailability } from "@/lib/inventory-field-projection";
import { segmentClass, segmentedGroupClass } from "@/components/ui/Segmented";
import { Select } from "@/components/Select";
import { Badge, CountPill } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { AvailabilityBadge, QuantityAvailabilityBadge } from "./AvailabilityBadge";
import * as T from "./table";
import {
  ItemFormModal,
  type GroupedOpts,
  type Opt,
} from "./ItemFormModal";

type OptionKind = keyof GroupedOpts;

/** Schlanke Zeilen-Projektion fürs Board: nur die hier angezeigten/gefilterten
 *  Felder gehen an den Client (Notizen, Zustandsnotiz usw. bleiben serverseitig). */
export type BoardItemRow = Omit<
  Pick<
    InventoryItemView,
    | "id" | "name" | "groupName" | "number" | "serialNumber" | "vendor"
    | "categoryIds" | "categoryNames" | "locationId" | "locationName"
    | "availability" | "quantity" | "availableQuantity" | "openDefects"
    | "activeBorrower" | "activeUntil" | "price" | "purchaseDate"
  >,
  "availability" | "availableQuantity"
> & {
  availability: DisplayAvailability | null;
  availableQuantity: number | null;
};

type Col = { key: string; label: string; always?: boolean };

const COLUMNS: Col[] = [
  { key: "name", label: "Bezeichnung", always: true },
  { key: "group", label: "Obergruppe" },
  { key: "number", label: "Inv.-Nr." },
  { key: "serial_number", label: "Seriennr." },
  { key: "category", label: "Kategorie" },
  { key: "location", label: "Standort" },
  { key: "current_holder", label: "Aktuell bei" },
  { key: "availability", label: "Verfügbarkeit" },
  { key: "price", label: "Einzelpreis" },
  { key: "purchase_date", label: "Kaufdatum" },
  { key: "vendor", label: "Händler" },
];

function availOptions(showLendable: boolean) {
  return [
    { value: "", label: "Verfügbarkeit: alle" },
    { value: "available", label: "verfügbar" },
    { value: "lent", label: "entliehen" },
    showLendable
      ? { value: "not_lendable", label: "nicht entleihbar" }
      : { value: "unavailable", label: "nicht verfügbar" },
  ];
}

const itemHref = (id: number) => `/intern/inventar/item/${id}`;

/** Spaltenspezifische Zellklassen: Kennungen/Daten/Beträge ohne Umbruch. */
function cellClass(key: string, first: boolean, indent: boolean): string {
  if (first)
    return `${T.td} sticky left-0 z-[1] min-w-[15rem] bg-surface transition-colors duration-fast group-hover:bg-surface-hover ${indent ? "pl-10" : ""}`;
  switch (key) {
    case "number":
    case "serial_number":
      return T.tdId;
    case "price":
      return T.tdRight;
    case "purchase_date":
      return `${T.td} whitespace-nowrap tabular-nums text-secondary`;
    case "availability":
    case "group":
      return `${T.td} whitespace-nowrap`;
    case "location":
    case "vendor":
    case "current_holder":
      return `${T.tdMuted} min-w-[8rem]`;
    case "category":
      return `${T.td} min-w-[9rem]`;
    default:
      return T.td;
  }
}

export function InventoryBoardView({
  boardId,
  visibleFields,
  numberingEnabled,
  initialOptions,
  groupNames,
  items,
  canEdit = true,
}: {
  canEdit?: boolean;
  boardId: number;
  visibleFields: string[];
  numberingEnabled: boolean;
  initialOptions: GroupedOpts;
  groupNames: string[];
  items: BoardItemRow[];
}) {
  const router = useRouter();
  const [options, setOptions] = useState<GroupedOpts>(initialOptions);
  const [createOpen, setCreateOpen] = useState(false);

  const [query, setQuery] = useState("");
  // Tippen bleibt flüssig: die Tabelle filtert mit leicht verzögertem Wert.
  const deferredQuery = useDeferredValue(query);
  const [fCategory, setFCategory] = useState<number | null>(null);
  const [fLocation, setFLocation] = useState<number | null>(null);
  const [fAvail, setFAvail] = useState<string>("");
  const [grouped, setGrouped] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const cols = useMemo(
    () => COLUMNS.filter((c) => c.always || visibleFields.includes(c.key)),
    [visibleFields],
  );

  // Suchtext je Gegenstand einmal pro Datenstand statt bei jedem Tastendruck.
  const indexed = useMemo(
    () =>
      items.map((it) => ({
        it,
        hay: `${it.name} ${it.groupName ?? ""} ${it.number ?? ""} ${it.serialNumber ?? ""} ${it.vendor ?? ""} ${it.categoryNames.join(" ")}`.toLowerCase(),
      })),
    [items],
  );

  // Gruppierung nur anbieten, wenn das Feld aktiv ist und Gruppen vorkommen.
  const hasGroups = useMemo(
    () =>
      visibleFields.includes("group") &&
      items.some((it) => (it.groupName ?? "").trim() !== ""),
    [visibleFields, items],
  );

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    const out: BoardItemRow[] = [];
    for (const { it, hay } of indexed) {
      if (q && !hay.includes(q)) continue;
      if (fCategory != null && !it.categoryIds.includes(fCategory)) continue;
      if (fLocation != null && it.locationId !== fLocation) continue;
      if (fAvail && it.availability !== fAvail) continue;
      out.push(it);
    }
    return out;
  }, [indexed, deferredQuery, fCategory, fLocation, fAvail]);

  // Nach „Obergruppe" bündeln: gleiche groupName → ein Sammel-Posten,
  // Gegenstände ohne Obergruppe bleiben einzeln.
  const groups = useMemo(() => {
    const map = new Map<string, BoardItemRow[]>();
    const singles: BoardItemRow[] = [];
    for (const it of filtered) {
      const g = (it.groupName ?? "").trim();
      if (!g) {
        singles.push(it);
        continue;
      }
      const arr = map.get(g) ?? [];
      arr.push(it);
      map.set(g, arr);
    }
    // Stückzahl der Obergruppe = Summe der Einzel-Stückzahlen, NICHT die Anzahl
    // der Datensätze: ein Mitglied mit quantity > 1 zählt entsprechend mehrfach
    // (z. B. 3 + 4 = 7). Verfügbar analog die Summe der freien Mengen
    // (availableQuantity ist bei nicht entleihbaren/defekten Stücken 0).
    const grouped = [...map.entries()].map(([name, its]) => ({
      key: `g:${name}`,
      name,
      items: its,
      total: its.reduce((s, i) => s + i.quantity, 0),
      available: its.reduce((s, i) => s + (i.availableQuantity ?? 0), 0),
    }));
    const single = singles.map((it) => ({
      key: `i:${it.id}`,
      name: null as string | null,
      items: [it],
      total: it.quantity,
      available: it.availableQuantity ?? 0,
    }));
    return [...grouped, ...single].sort((a, b) =>
      (a.name ?? a.items[0].name).localeCompare(b.name ?? b.items[0].name),
    );
  }, [filtered]);

  const toggleExpand = useCallback((key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Navigation: Detailseite beim Überfahren vorladen, Klick auf die Zeile öffnet.
  const openItem = useCallback((id: number) => router.push(itemHref(id)), [router]);
  const prefetchItem = useCallback((id: number) => router.prefetch(itemHref(id)), [router]);

  const onSaved = useCallback(() => {
    setCreateOpen(false);
    router.refresh();
  }, [router]);
  const closeCreate = useCallback(() => setCreateOpen(false), []);
  const onOptionAdded = useCallback((kind: OptionKind, opt: Opt) => {
    setOptions((prev) => ({
      ...prev,
      [kind]: [...prev[kind], opt].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }, []);

  const showCat = visibleFields.includes("category") && options.category.length > 0;
  const showLoc = visibleFields.includes("location") && options.location.length > 0;
  const showAvail = visibleFields.includes("availability");
  const showLendable = visibleFields.includes("lendable");
  const availabilityFilterOptions = useMemo(() => availOptions(showLendable), [showLendable]);
  const stale = query !== deferredQuery;

  return (
    <div className="space-y-4">
      {/* Filterleiste — alle Bedienelemente einheitlich 36 px hoch */}
      <div data-live-refresh-filter className="card flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
          <Icon
            icon={Search}
            size={16}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Suche (Bezeichnung, Nummer, Händler) …"
            aria-label="Gegenstände durchsuchen"
            className="input pl-9"
          />
        </div>
        {showCat && (
          <FilterSelect
            label="Kategorie"
            options={options.category}
            value={fCategory}
            onChange={setFCategory}
          />
        )}
        {showLoc && (
          <FilterSelect
            label="Standort"
            options={options.location}
            value={fLocation}
            onChange={setFLocation}
          />
        )}
        {showAvail && (
          <Select
            className="w-auto"
            placeholder="Verfügbarkeit: alle"
            value={fAvail}
            onChange={setFAvail}
            options={availabilityFilterOptions}
          />
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {hasGroups && (
            <div
              className={segmentedGroupClass}
              role="group"
              aria-label="Darstellung"
            >
              <button
                type="button"
                aria-pressed={grouped}
                onClick={() => setGrouped(true)}
                className={segmentClass(grouped)}
              >
                Nach Obergruppe
              </button>
              <button
                type="button"
                aria-pressed={!grouped}
                onClick={() => setGrouped(false)}
                className={segmentClass(!grouped)}
              >
                Liste
              </button>
            </div>
          )}
          {canEdit && <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="btn-primary"
          >
            + Neuer Gegenstand
          </button>}
        </div>
      </div>

      {items.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Package}
            title="Noch keine Gegenstände"
            description={canEdit ? "Lege den ersten über „+ Neuer Gegenstand“ an." : "In diesem Inventar sind noch keine Gegenstände erfasst."}
          />
        </div>
      ) : (
        <div className={T.tableCard}>
          <div className="flex items-center justify-between gap-2 border-b border-subtle px-4 py-2 text-xs text-muted" aria-live="polite">
            <span>
              {filtered.length === items.length
                ? `${items.length} ${items.length === 1 ? "Gegenstand" : "Gegenstände"}`
                : `${filtered.length} von ${items.length} Gegenständen`}
            </span>
          </div>
          <div className={`${T.tableScroll} transition-opacity duration-fast ${stale ? "opacity-70" : ""}`}>
            <table className={T.tableEl}>
              <thead className={T.theadRow}>
                <tr>
                  {cols.map((c, i) => (
                    <th
                      key={c.key}
                      scope="col"
                      className={`${c.key === "price" ? T.thRight : T.th} ${i === 0 ? "sticky left-0 z-[2] bg-sunken" : ""}`}
                    >
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grouped
                  ? groups.map((g) => {
                      if (g.name === null) {
                        return (
                          <ItemRow
                            key={g.key}
                            item={g.items[0]}
                            cols={cols}
                            onOpen={openItem}
                            onPrefetch={prefetchItem}
                          />
                        );
                      }
                      const isOpen = expanded.has(g.key);
                      return (
                        <Fragment key={g.key}>
                          <GroupRow
                            groupKey={g.key}
                            name={g.name}
                            count={g.items.length}
                            total={g.total}
                            available={g.available}
                            showAvail={showAvail}
                            open={isOpen}
                            colSpan={cols.length}
                            onToggle={toggleExpand}
                          />
                          {isOpen &&
                            g.items.map((it) => (
                              <ItemRow
                                key={it.id}
                                item={it}
                                cols={cols}
                                indent
                                onOpen={openItem}
                                onPrefetch={prefetchItem}
                              />
                            ))}
                        </Fragment>
                      );
                    })
                  : filtered.map((it) => (
                      <ItemRow
                        key={it.id}
                        item={it}
                        cols={cols}
                        onOpen={openItem}
                        onPrefetch={prefetchItem}
                      />
                    ))}
                {filtered.length === 0 && (
                  <tr>
                    <td
                      colSpan={cols.length}
                      className="px-4 py-10 text-center text-sm text-muted"
                    >
                      Keine Treffer für die aktuelle Filterung.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canEdit && createOpen && (
        <ItemFormModal
          boardId={boardId}
          item={null}
          visibleFields={visibleFields}
          options={options}
          groupNames={groupNames}
          numberingEnabled={numberingEnabled}
          onClose={closeCreate}
          onSaved={onSaved}
          onOptionAdded={onOptionAdded}
        />
      )}
    </div>
  );
}

/** Kopfzeile einer Obergruppe: aufklappbar, mit Stückzahl und freier Menge. */
const GroupRow = memo(function GroupRow({
  groupKey,
  name,
  count,
  total,
  available,
  showAvail,
  open,
  colSpan,
  onToggle,
}: {
  groupKey: string;
  name: string;
  count: number;
  total: number;
  available: number;
  showAvail: boolean;
  open: boolean;
  colSpan: number;
  onToggle: (key: string) => void;
}) {
  return (
    <tr className="bg-sunken/40 transition-colors duration-fast hover:bg-sunken/70">
      <td colSpan={colSpan} className="border-b border-subtle p-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => onToggle(groupKey)}
          className="flex min-h-11 w-full items-center px-4 py-2 text-left outline-none focus-visible:shadow-focus"
        >
          <span className="sticky left-4 inline-flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex text-muted transition-transform duration-base ${open ? "rotate-90" : ""}`}
            >
              <Icon icon={ChevronRight} />
            </span>
            <span className="font-semibold text-primary">{name}</span>
            <CountPill label={`${count} Einträge`}>{count}</CountPill>
            <Badge tone="neutral" className="tabular-nums">{total} Stück</Badge>
            {showAvail && (
              <Badge tone={available > 0 ? "success" : "warning"} className="tabular-nums">
                {available} verfügbar
              </Badge>
            )}
          </span>
        </button>
      </td>
    </tr>
  );
});

const ItemRow = memo(function ItemRow({
  item,
  cols,
  indent = false,
  onOpen,
  onPrefetch,
}: {
  item: BoardItemRow;
  cols: Col[];
  indent?: boolean;
  onOpen: (id: number) => void;
  onPrefetch: (id: number) => void;
}) {
  return (
    <tr
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a") || window.getSelection()?.toString()) return;
        onOpen(item.id);
      }}
      onMouseEnter={() => onPrefetch(item.id)}
      className={T.rowLink}
    >
      {cols.map((c, i) => (
        <td key={c.key} className={cellClass(c.key, i === 0, indent && i === 0)}>
          {i === 0 ? <NameCell item={item} /> : renderCell(c.key, item)}
        </td>
      ))}
    </tr>
  );
});

function NameCell({ item }: { item: BoardItemRow }) {
  return (
    <span className="flex items-center gap-2 whitespace-nowrap">
      <Link
        href={itemHref(item.id)}
        prefetch={false}
        className="font-medium text-primary no-underline outline-none hover:text-link"
      >
        {item.name || "—"}
      </Link>
      {item.quantity > 1 && (
        <Badge tone="neutral" className="tabular-nums">{item.quantity} Stück</Badge>
      )}
      {item.openDefects > 0 && (
        <Badge
          tone="warning"
          icon={TriangleAlert}
          title={`${item.openDefects} offene(r) Mangel/Mängel`}
          className="tabular-nums"
        >
          {item.openDefects}
        </Badge>
      )}
    </span>
  );
}

const DASH = <span className={T.empty}>—</span>;

function renderCell(key: string, it: BoardItemRow) {
  switch (key) {
    case "current_holder":
      return it.activeBorrower ?? DASH;
    case "availability":
      if (it.availability == null) return DASH;
      if (it.quantity > 1 && it.availableQuantity != null)
        return (
          <QuantityAvailabilityBadge
            available={it.availableQuantity}
            total={it.quantity}
            availability={it.availability}
          />
        );
      return (
        <AvailabilityBadge availability={it.availability} until={it.activeUntil} />
      );
    case "group":
      return it.groupName ? <Badge tone="neutral">{it.groupName}</Badge> : DASH;
    case "number":
      return it.number ?? DASH;
    case "serial_number":
      return it.serialNumber ?? DASH;
    case "category":
      return it.categoryNames.length ? (
        <span className="flex flex-wrap gap-1">
          {it.categoryNames.map((n) => (
            <Badge key={n} tone="neutral">{n}</Badge>
          ))}
        </span>
      ) : (
        DASH
      );
    case "location":
      return it.locationName ?? DASH;
    case "price":
      return it.price == null ? DASH : T.formatEuro(it.price);
    case "purchase_date":
      return it.purchaseDate ? T.formatIsoDate(it.purchaseDate) : DASH;
    case "vendor":
      return it.vendor ?? DASH;
    default:
      return DASH;
  }
}

function FilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Opt[];
  value: number | null;
  onChange: (v: number | null) => void;
}) {
  const selectOptions = useMemo(
    () => [
      { value: "", label: `${label}: alle` },
      ...options.map((o) => ({ value: String(o.id), label: o.name })),
    ],
    [label, options],
  );
  return (
    <Select
      className="w-auto"
      placeholder={`${label}: alle`}
      searchable={options.length > 8}
      value={value == null ? "" : String(value)}
      onChange={(v) => onChange(v ? Number(v) : null)}
      options={selectOptions}
    />
  );
}
