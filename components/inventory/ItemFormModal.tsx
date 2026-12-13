// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { Check, Trash2 } from "lucide-react";
import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { AnchoredPopover } from "@/components/AnchoredPopover";
import { Select } from "@/components/Select";
import { Modal } from "@/components/Modal";
import {
  addInventoryOptionAction,
  createInventoryItemAction,
  deleteInventoryItemAction,
  updateInventoryItemAction,
  type ItemActionState,
} from "@/app/intern/inventar/[id]/item-actions";
import type { InventoryItemView } from "@/lib/inventory-items";

export type Opt = { id: number; name: string };
export type GroupedOpts = {
  category: Opt[];
  location: Opt[];
  loan_status: Opt[];
};
type OptionKind = keyof GroupedOpts;

function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return "";
  return (cents / 100).toFixed(2).replace(".", ",");
}

export function ItemFormModal({
  boardId,
  item,
  visibleFields,
  options,
  groupNames,
  numberingEnabled,
  onClose,
  onSaved,
  onOptionAdded,
}: {
  boardId: number;
  item: InventoryItemView | null;
  visibleFields: string[];
  options: GroupedOpts;
  groupNames: string[];
  numberingEnabled: boolean;
  onClose: () => void;
  onSaved: () => void;
  onOptionAdded: (kind: OptionKind, opt: Opt) => void;
}) {
  const isEdit = !!item;
  const [state, formAction, pending] = useActionState(
    isEdit ? updateInventoryItemAction : createInventoryItemAction,
    {} as ItemActionState,
  );
  const [delState, delAction, delPending] = useActionState(
    deleteInventoryItemAction,
    {} as ItemActionState,
  );

  const [locationId, setLocationId] = useState<number | null>(
    item?.locationId ?? null,
  );
  const [lendable, setLendable] = useState<boolean>(item?.lendable ?? true);
  const [categoryIds, setCategoryIds] = useState<number[]>(
    item?.categoryIds ?? [],
  );
  const [groupName, setGroupName] = useState<string | null>(
    item?.groupName ?? null,
  );
  // Vorhandene Gruppennamen + ggf. der aktuelle (falls noch nicht in der Liste).
  const [groupOptions, setGroupOptions] = useState<string[]>(() => {
    const set = new Set(groupNames);
    if (item?.groupName) set.add(item.groupName);
    return Array.from(set).sort((a, b) => a.localeCompare(b, "de"));
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteWord,setDeleteWord]=useState("");

  useEffect(() => {
    if (state.ok || delState.ok) onSaved();
  }, [state.ok, delState.ok, onSaved]);

  const show = (k: string) => visibleFields.includes(k);

  async function addOption(kind: OptionKind, name: string) {
    const res = await addInventoryOptionAction({ boardId, kind, name });
    if ("error" in res) return res.error;
    onOptionAdded(kind, { id: res.id, name: res.name });
    if (kind === "category") setCategoryIds((ids) => [...ids, res.id]);
    if (kind === "location") setLocationId(res.id);
    return null;
  }

  const hasEinordnung = show("category") || show("location");
  const hasZustand = show("condition") || show("lendable");
  const hasKauf = show("price") || show("purchase_date") || show("vendor");

  return (
    <Modal
      open
      portal
      onClose={onClose}
      title={isEdit ? "Gegenstand bearbeiten" : "Neuer Gegenstand"}
      maxWidth="max-w-4xl"
    >
      <form action={formAction} noValidate>
        {isEdit ? (
          <input type="hidden" name="itemId" value={item.id} />
        ) : (
          <input type="hidden" name="boardId" value={boardId} />
        )}

        <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
          {/* Linke Spalte: Stammdaten */}
          <FormSection title="Allgemein">
            {/* Bezeichnung — immer sichtbar, Pflicht */}
            <div>
              <label htmlFor="it-name" className="label">
                Bezeichnung
              </label>
              <input
                id="it-name"
                name="name"
                className="input"
                required
                autoFocus
                defaultValue={item?.name ?? ""}
                placeholder="z. B. Bierzeltgarnitur"
              />
            </div>

            {show("group") && (
              <GroupSelect
                options={groupOptions}
                value={groupName}
                onChange={setGroupName}
                onAdd={(name) => {
                  setGroupOptions((prev) =>
                    prev.includes(name)
                      ? prev
                      : [...prev, name].sort((a, b) => a.localeCompare(b, "de")),
                  );
                  setGroupName(name);
                }}
              />
            )}

            {/* Stückzahl — immer verfügbar (eine Nummer, mehrere Einheiten). */}
            <div>
              <label htmlFor="it-quantity" className="label">
                Stückzahl
              </label>
              <input
                id="it-quantity"
                name="quantity"
                type="number"
                min={1}
                step={1}
                className="input tabular-nums sm:w-40"
                defaultValue={String(item?.quantity ?? 1)}
              />
              <p className="mt-1.5 text-xs text-muted">
                Anzahl physischer Einheiten dieses Gegenstands (z. B. 100 Becher).
                Davon kann eine beliebige Menge ausgeliehen werden. Standard 1.
              </p>
            </div>

            {(show("number") || show("serial_number")) && (
              <div className="grid gap-4 sm:grid-cols-2">
                {show("number") && (
                  <div>
                    <label htmlFor="it-number" className="label">
                      Inventarnummer
                    </label>
                    <input
                      id="it-number"
                      name="number"
                      className="input tabular-nums"
                      defaultValue={item?.number ?? ""}
                      placeholder={
                        numberingEnabled && !isEdit
                          ? "wird automatisch vergeben"
                          : "frei vergeben"
                      }
                    />
                  </div>
                )}
                {show("serial_number") && (
                  <div>
                    <label htmlFor="it-serial" className="label">
                      Seriennummer (nur intern)
                    </label>
                    <input
                      id="it-serial"
                      name="serialNumber"
                      className="input tabular-nums"
                      defaultValue={item?.serialNumber ?? ""}
                    />
                  </div>
                )}
              </div>
            )}
          </FormSection>

          {/* Rechte Spalte: Einordnung + Zustand */}
          {(hasEinordnung || hasZustand) && (
            <div className="space-y-6">
              {hasEinordnung && (
                <FormSection title="Einordnung">
                  {show("category") && (
                    <CategorySelect
                      label="Kategorie"
                      options={options.category}
                      selected={categoryIds}
                      onToggle={(id) =>
                        setCategoryIds((ids) =>
                          ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
                        )
                      }
                      onAdd={(name) => addOption("category", name)}
                    />
                  )}

                  {show("location") && (
                    <SingleSelect
                      label="Standort"
                      options={options.location}
                      value={locationId}
                      onChange={setLocationId}
                      onAdd={(name) => addOption("location", name)}
                    />
                  )}
                </FormSection>
              )}

              {hasZustand && (
                <FormSection title="Zustand & Ausleihe">
                  {show("condition") && (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div>
                        <label className="label">Zustand (intern)</label>
                        <Select
                          portal
                          name="condition"
                          defaultValue={item?.condition ?? "active"}
                          options={[
                            { value: "active", label: "Aktiv" },
                            { value: "defect", label: "Defekt" },
                            { value: "lost", label: "Verloren gegangen" },
                          ]}
                        />
                      </div>
                      <div>
                        <label htmlFor="it-condnote" className="label">
                          Notiz zum Zustand
                        </label>
                        <input
                          id="it-condnote"
                          name="conditionNote"
                          className="input"
                          defaultValue={item?.conditionNote ?? ""}
                          placeholder="z. B. Bein gebrochen, Sommerfest 2026"
                        />
                      </div>
                    </div>
                  )}

                  {show("lendable") && (
                    <div>
                      <span className="label">Entleihbar</span>
                      <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-lg border border-subtle bg-surface px-3 py-2 transition-colors duration-fast hover:bg-surface-hover">
                        <input
                          type="checkbox"
                          checked={lendable}
                          onChange={(e) => setLendable(e.target.checked)}
                          className="h-4 w-4 shrink-0 accent-brand-600"
                        />
                        <span className="text-sm text-secondary">
                          Gegenstand ist entleihbar (sonst öffentlich nicht sichtbar)
                        </span>
                      </label>
                    </div>
                  )}
                </FormSection>
              )}
            </div>
          )}

          {/* Volle Breite: Kauf, Notizen, Belege */}
          {hasKauf && (
            <FormSection title="Kauf" className="md:col-span-2">
              <div className="grid gap-4 sm:grid-cols-3">
                {show("price") && (
                  <div>
                    <label htmlFor="it-price" className="label">
                      Einzelpreis (€)
                    </label>
                    <input
                      id="it-price"
                      name="price"
                      inputMode="decimal"
                      className="input text-right tabular-nums"
                      defaultValue={centsToInput(item?.price)}
                      placeholder="0,00"
                    />
                  </div>
                )}
                {show("purchase_date") && (
                  <div>
                    <label htmlFor="it-pdate" className="label">
                      Kaufdatum
                    </label>
                    <input
                      id="it-pdate"
                      name="purchaseDate"
                      type="date"
                      className="input"
                      defaultValue={item?.purchaseDate ?? ""}
                    />
                  </div>
                )}
                {show("vendor") && (
                  <div>
                    <label htmlFor="it-vendor" className="label">
                      Händler
                    </label>
                    <input
                      id="it-vendor"
                      name="vendor"
                      className="input"
                      defaultValue={item?.vendor ?? ""}
                    />
                  </div>
                )}
              </div>
            </FormSection>
          )}

          {(show("notes") || !isEdit) && (
            <FormSection title={show("notes") ? (isEdit ? "Notizen" : "Notizen & Belege") : "Kaufbelege"} className="md:col-span-2">
              {show("notes") && (
                <div>
                  <label htmlFor="it-notes" className="label">
                    Notizen
                  </label>
                  <textarea
                    id="it-notes"
                    name="notes"
                    rows={3}
                    className="input"
                    defaultValue={item?.notes ?? ""}
                  />
                </div>
              )}

              {/* Kaufbelege direkt beim Anlegen (nur im Erstellen-Modus). */}
              {!isEdit && (
                <div>
                  <label htmlFor="it-receipts" className="label">
                    Kaufbelege (optional, mehrere möglich)
                  </label>
                  <input
                    id="it-receipts"
                    type="file"
                    name="receiptFiles"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="block w-full text-sm text-secondary file:mr-3 file:inline-flex file:h-9 file:cursor-pointer file:items-center file:rounded-lg file:border file:border-solid file:border-strong file:bg-surface file:px-3.5 file:text-sm file:font-medium file:text-neutral-800 hover:file:bg-surface-hover"
                  />
                </div>
              )}
            </FormSection>
          )}
        </div>

        {/* versteckte Felder für die Custom-Selects */}
        {show("group") && (
          <input type="hidden" name="groupName" value={groupName ?? ""} />
        )}
        {show("location") && (
          <input type="hidden" name="locationId" value={locationId ?? ""} />
        )}
        {show("lendable") && (
          <input type="hidden" name="lendable" value={lendable ? "1" : "0"} />
        )}
        {show("category") &&
          categoryIds.map((id) => (
            <input key={id} type="hidden" name="categoryIds" value={id} />
          ))}

        {/* Fußzeile bleibt beim Scrollen am unteren Rand des Dialogs sichtbar. */}
        <div className="sticky -bottom-6 z-[1] -mx-6 -mb-6 mt-6 border-t border-subtle bg-surface px-6 py-4">
          {(state.error || delState.error) && (
            <p role="alert" className="mb-3 text-sm text-danger-700">
              {state.error || delState.error}
            </p>
          )}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              {isEdit &&
                (confirmDelete ? (
                  <span className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col text-small text-secondary">Zum endgültigen Löschen LÖSCHEN eingeben<input className="input mt-1 w-44" name="confirmation" placeholder="LÖSCHEN" value={deleteWord} onChange={event=>setDeleteWord(event.target.value)} autoComplete="off"/></label>
                    <button
                      type="submit"
                      formAction={delAction}
                      name="itemId"
                      value={item.id}
                      disabled={delPending||deleteWord.trim().toUpperCase()!=="LÖSCHEN"}
                      className="btn-danger-outline"
                    >
                      Wirklich löschen
                    </button>
                    <button
                      type="button"
                      onClick={() => {setConfirmDelete(false);setDeleteWord("");}}
                      className="btn-ghost"
                    >
                      Abbrechen
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {setConfirmDelete(true);setDeleteWord("");}}
                    className="btn-ghost text-danger-700 hover:bg-danger-50 hover:text-danger-800"
                  >
                    <Icon icon={Trash2} />
                    Löschen
                  </button>
                ))}
            </div>
            <div className="ml-auto flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary"
              >
                Abbrechen
              </button>
              <button type="submit" disabled={pending} className="btn-primary">
                {isEdit ? "Speichern" : "Anlegen"}
              </button>
            </div>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** Abschnitt im Formular mit kleinem Untertitel (DESIGN.md §8.11). */
function FormSection({
  title,
  className = "",
  children,
}: {
  title: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`min-w-0 space-y-4 ${className}`}>
      <h3 className="border-b border-subtle pb-2 text-xs font-semibold uppercase tracking-wide text-muted">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** Suchbare Einfachauswahl für „Obergruppe" (wie Standort), Werte sind
 *  Strings; neue Obergruppen werden lokal ergänzt (erst beim Speichern
 *  persistiert). Das zugrunde liegende Feld heißt weiterhin `groupName`. */
function GroupSelect({
  options,
  value,
  onChange,
  onAdd,
}: {
  options: string[];
  value: string | null;
  onChange: (v: string | null) => void;
  onAdd: (name: string) => void;
}) {
  return (
    <div>
      <label className="label">Obergruppe</label>
      <Select
        portal
        placeholder="— keine —"
        searchable
        value={value ?? ""}
        onChange={(v) => onChange(v || null)}
        options={[
          { value: "", label: "— keine —" },
          ...options.map((g) => ({ value: g, label: g })),
        ]}
      />
      <AddOption
        placeholder="Neue Obergruppe …"
        onAdd={async (name) => {
          onAdd(name);
          return null;
        }}
      />
      <p className="mt-1.5 text-xs text-muted">
        Gleiche Obergruppe = ein Sammel-Posten. Die Stückzahl der Obergruppe ist
        die Summe der Einzel-Stückzahlen; jedes Stück behält seine eigene
        Inventarnummer.
      </p>
    </div>
  );
}

function SingleSelect({
  label,
  options,
  value,
  onChange,
  onAdd,
}: {
  label: string;
  options: Opt[];
  value: number | null;
  onChange: (v: number | null) => void;
  onAdd: (name: string) => Promise<string | null>;
}) {
  return (
    <div>
      <label className="label">{label}</label>
      <Select
        portal
        placeholder="— keine —"
        searchable
        value={value == null ? "" : String(value)}
        onChange={(v) => onChange(v ? Number(v) : null)}
        options={[
          { value: "", label: "— keine —" },
          ...options.map((o) => ({ value: String(o.id), label: o.name })),
        ]}
      />
      <AddOption placeholder={`Neuer ${label} …`} onAdd={onAdd} />
    </div>
  );
}

/** Suchbares Mehrfach-Select (Kategorie): Dropdown mit Suche + Chips über die
 *  gesamte Breite, plus „neu hinzufügen" darunter. */
function CategorySelect({
  label,
  options,
  selected,
  onToggle,
  onAdd,
}: {
  label: string;
  options: Opt[];
  selected: number[];
  onToggle: (id: number) => void;
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current && !ref.current.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const q = query.trim().toLowerCase();
  const visible = q
    ? options.filter((o) => o.name.toLowerCase().includes(q))
    : options;
  const selectedOpts = options.filter((o) => selected.includes(o.id));

  return (
    <div>
      <label className="label">{label}</label>
      <div ref={ref} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border border-strong bg-surface px-3 py-1.5 text-left text-sm text-primary shadow-xs transition-[border-color,box-shadow] duration-fast hover:border-neutral-400 focus:outline-none focus-visible:border-brand-500 focus-visible:shadow-focus ${open ? "border-brand-500 shadow-focus" : ""}`}
        >
          <span className="flex flex-wrap gap-1">
            {selectedOpts.length ? (
              selectedOpts.map((o) => (
                <span
                  key={o.id}
                  className="inline-flex h-5 items-center rounded-md bg-brand-50 px-1.5 text-xs font-medium text-brand-800 ring-1 ring-inset ring-brand-200/80"
                >
                  {o.name}
                </span>
              ))
            ) : (
              <span className="text-disabled">Kategorien wählen…</span>
            )}
          </span>
          <svg
            width="16"
            height="16"
            viewBox="0 0 20 20"
            fill="none"
            className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden
          >
            <path
              d="M5 7.5 10 12.5 15 7.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {open && (
          <AnchoredPopover anchor={ref}>
          <div ref={menuRef} className="animate-pop-in rounded-xl border border-subtle bg-surface p-1.5 text-sm shadow-lg">
            <div className="-mx-1.5 -mt-1.5 mb-1.5 border-b border-subtle bg-surface-hover p-2">
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}
                placeholder="Suchen…"
                aria-label="Kategorien durchsuchen"
                className="h-8 w-full rounded-lg border border-strong bg-surface px-2.5 text-sm text-primary placeholder:text-disabled focus:border-brand-500 focus:outline-none"
              />
            </div>
            <ul className="max-h-60 overflow-auto">
              {visible.length === 0 ? (
                <li className="px-2.5 py-2 text-small text-muted">Keine Treffer</li>
              ) : (
                visible.map((o) => {
                  const isSel = selected.includes(o.id);
                  return (
                    <li key={o.id}>
                      <button
                        type="button"
                        onClick={() => onToggle(o.id)}
                        className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-fast hover:bg-neutral-50 ${
                          isSel
                            ? "bg-selected font-medium text-brand-800"
                            : "text-primary"
                        }`}
                      >
                        <span className="inline-flex w-4 shrink-0 text-brand-600">{isSel ? <Icon icon={Check} size={14} /> : null}</span>
                        {o.name}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>
          </AnchoredPopover>
        )}
      </div>
      <AddOption placeholder="Neue Kategorie …" onAdd={onAdd} />
    </div>
  );
}

function AddOption({
  placeholder,
  onAdd,
}: {
  placeholder: string;
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setErr(null);
    const error = await onAdd(trimmed);
    setBusy(false);
    if (error) setErr(error);
    else setName("");
  }

  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={placeholder}
          className="input flex-1"
        />
        <button
          type="button"
          onClick={submit}
          disabled={busy || !name.trim()}
          className="btn-secondary shrink-0"
        >
          Hinzufügen
        </button>
      </div>
      {err && <p className="mt-1 text-xs text-danger-700">{err}</p>}
    </div>
  );
}
