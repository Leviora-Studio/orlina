// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Icon } from "@/components/ui/Icon";
import { Check, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useActionState, useEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { AnchoredPopover } from "@/components/AnchoredPopover";
import { Select } from "@/components/Select";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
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
  const hasNotes = show("notes") || !isEdit;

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

        <div className="divide-y divide-subtle">
          <FormSection title="Allgemein">
            {/* Bezeichnung — immer sichtbar, Pflicht */}
            <Field label="Bezeichnung" htmlFor="it-name" className={W.wide}>
              <input
                id="it-name"
                name="name"
                className="input"
                required
                autoFocus
                defaultValue={item?.name ?? ""}
                placeholder="z. B. Bierzeltgarnitur"
              />
            </Field>

            {/* Stückzahl — immer verfügbar (eine Nummer, mehrere Einheiten). */}
            <Field
              label="Stückzahl"
              htmlFor="it-quantity"
              className={W.short}
              hint="Physische Einheiten, z. B. 100 Becher."
            >
              <input
                id="it-quantity"
                name="quantity"
                type="number"
                min={1}
                step={1}
                className="input tabular-nums"
                defaultValue={String(item?.quantity ?? 1)}
              />
            </Field>

            {show("group") && (
              <GroupSelect
                className={W.half}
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

            {show("number") && (
              <Field label="Inventarnummer" htmlFor="it-number" className={W.short}>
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
              </Field>
            )}
            {show("serial_number") && (
              <Field label="Seriennummer (nur intern)" htmlFor="it-serial" className={W.short}>
                <input
                  id="it-serial"
                  name="serialNumber"
                  className="input tabular-nums"
                  defaultValue={item?.serialNumber ?? ""}
                />
              </Field>
            )}
          </FormSection>

          {hasEinordnung && (
            <FormSection title="Einordnung">
              {show("category") && (
                <CategorySelect
                  className={W.half}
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
                  className={W.half}
                  label="Standort"
                  addLabel="Neuen Standort anlegen"
                  placeholder="Neuer Standort …"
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
                <>
                  <Field label="Zustand (intern)" htmlFor="it-condition" className={W.short}>
                    <Select
                      portal
                      id="it-condition"
                      name="condition"
                      defaultValue={item?.condition ?? "active"}
                      options={[
                        { value: "active", label: "Aktiv" },
                        { value: "defect", label: "Defekt" },
                        { value: "lost", label: "Verloren gegangen" },
                      ]}
                    />
                  </Field>
                  <Field label="Notiz zum Zustand" htmlFor="it-condnote" className={W.wide}>
                    <input
                      id="it-condnote"
                      name="conditionNote"
                      className="input"
                      defaultValue={item?.conditionNote ?? ""}
                      placeholder="z. B. Bein gebrochen, Sommerfest 2026"
                    />
                  </Field>
                </>
              )}

              {show("lendable") && (
                <label className={`flex cursor-pointer items-start gap-3 ${W.full}`}>
                  <input
                    type="checkbox"
                    checked={lendable}
                    onChange={(e) => setLendable(e.target.checked)}
                    className="switch mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-primary">Entleihbar</span>
                    <span className="block text-xs text-muted">
                      Nicht entleihbare Gegenstände sind öffentlich nicht sichtbar.
                    </span>
                  </span>
                </label>
              )}
            </FormSection>
          )}

          {hasKauf && (
            <FormSection title="Kauf">
              {show("price") && (
                <Field label="Einzelpreis (€)" htmlFor="it-price" className={W.short}>
                  <input
                    id="it-price"
                    name="price"
                    inputMode="decimal"
                    className="input text-right tabular-nums"
                    defaultValue={centsToInput(item?.price)}
                    placeholder="0,00"
                  />
                </Field>
              )}
              {show("purchase_date") && (
                <Field label="Kaufdatum" className={W.short}>
                  <DatePicker name="purchaseDate" ariaLabel="Kaufdatum" defaultValue={item?.purchaseDate ?? ""} portal />
                </Field>
              )}
              {show("vendor") && (
                <Field label="Händler" htmlFor="it-vendor" className={W.half}>
                  <input
                    id="it-vendor"
                    name="vendor"
                    className="input"
                    defaultValue={item?.vendor ?? ""}
                  />
                </Field>
              )}
            </FormSection>
          )}

          {hasNotes && (
            <FormSection title={show("notes") ? (isEdit ? "Notizen" : "Notizen & Belege") : "Kaufbelege"}>
              {show("notes") && (
                <Field label="Notizen" htmlFor="it-notes" className={W.full}>
                  <textarea
                    id="it-notes"
                    name="notes"
                    rows={3}
                    className="input"
                    defaultValue={item?.notes ?? ""}
                  />
                </Field>
              )}

              {/* Kaufbelege direkt beim Anlegen (nur im Erstellen-Modus). */}
              {!isEdit && (
                <Field
                  label="Kaufbelege (optional, mehrere möglich)"
                  htmlFor="it-receipts"
                  className={W.full}
                >
                  <input
                    id="it-receipts"
                    type="file"
                    name="receiptFiles"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="block w-full text-sm text-secondary file:mr-3 file:inline-flex file:h-9 file:cursor-pointer file:items-center file:rounded-lg file:border file:border-solid file:border-strong file:bg-surface file:px-3.5 file:text-sm file:font-medium file:text-neutral-800 hover:file:bg-surface-hover"
                  />
                </Field>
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
        <div className="sticky -bottom-6 z-[1] -mx-6 -mb-6 mt-2 space-y-3 border-t border-subtle bg-surface px-6 py-4">
          {(state.error || delState.error) && (
            <p role="alert" className="text-sm text-danger-700">
              {state.error || delState.error}
            </p>
          )}
          {isEdit && confirmDelete && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg bg-danger-50 p-3">
              <label className="flex min-w-0 flex-col text-small text-danger-800">
                Zum endgültigen Löschen LÖSCHEN eingeben
                <input
                  className="input mt-1.5 w-44"
                  name="confirmation"
                  placeholder="LÖSCHEN"
                  value={deleteWord}
                  onChange={(event) => setDeleteWord(event.target.value)}
                  autoComplete="off"
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="submit"
                  formAction={delAction}
                  name="itemId"
                  value={item.id}
                  disabled={delPending || deleteWord.trim().toUpperCase() !== "LÖSCHEN"}
                  className="btn-danger-outline"
                >
                  Wirklich löschen
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteWord("");
                  }}
                  className="btn-ghost"
                >
                  Abbrechen
                </button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            {isEdit && !confirmDelete ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(true);
                  setDeleteWord("");
                }}
                className="btn-ghost -ml-2 text-danger-700 hover:bg-danger-50 hover:text-danger-800"
              >
                <Icon icon={Trash2} />
                Löschen
              </button>
            ) : (
              <span aria-hidden />
            )}
            <div className="ml-auto flex gap-2">
              <button type="button" onClick={onClose} className="btn-secondary">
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

/** Feldbreiten im Formularraster: 1 Spalte mobil, 2 ab `sm`, 4 ab `lg`.
 *  Kurze Werte (Stückzahl, Preis, Datum, Nummern) bleiben schmal, Freitexte
 *  laufen über die volle Breite. */
const W = {
  short: "",
  half: "lg:col-span-2",
  wide: "sm:col-span-2 lg:col-span-3",
  full: "sm:col-span-2 lg:col-span-4",
} as const;

/** Abschnitt im Formular mit kleinem, ruhigem Untertitel (DESIGN.md §8.11). */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="min-w-0 py-5 first:pt-0">
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
        {title}
      </h3>
      <div className="grid grid-cols-1 items-start gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        {children}
      </div>
    </section>
  );
}

/** Beschriftetes Feld; optional mit Aktion rechts in der Labelzeile und
 *  kurzem Hinweis darunter. */
function Field({
  label,
  htmlFor,
  hint,
  action,
  className = "",
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className}`}>
      <div className="mb-1.5 flex min-h-5 items-end justify-between gap-2">
        <label htmlFor={htmlFor} className="text-small font-medium text-neutral-700">
          {label}
        </label>
        {action}
      </div>
      {children}
      {hint && <p className="mt-1.5 text-xs leading-snug text-muted">{hint}</p>}
    </div>
  );
}

/** Suchbare Einfachauswahl für „Obergruppe" (wie Standort), Werte sind
 *  Strings; neue Obergruppen werden lokal ergänzt (erst beim Speichern
 *  persistiert). Das zugrunde liegende Feld heißt weiterhin `groupName`. */
function GroupSelect({
  className,
  options,
  value,
  onChange,
  onAdd,
}: {
  className?: string;
  options: string[];
  value: string | null;
  onChange: (v: string | null) => void;
  onAdd: (name: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <Field
      label="Obergruppe"
      htmlFor="it-group"
      className={className}
      action={<AddTrigger ref={triggerRef} label="Neue Obergruppe anlegen" open={adding} onClick={() => setAdding((a) => !a)} />}
      hint="Gleiche Obergruppe = ein Sammel-Posten: Stückzahlen werden summiert, jedes Stück behält seine Inventarnummer."
    >
      <Select
        portal
        id="it-group"
        placeholder="— keine —"
        searchable
        value={value ?? ""}
        onChange={(v) => onChange(v || null)}
        options={[
          { value: "", label: "— keine —" },
          ...options.map((g) => ({ value: g, label: g })),
        ]}
      />
      {adding && (
        <AddOption
          placeholder="Neue Obergruppe …"
          onDone={() => {
            setAdding(false);
            triggerRef.current?.focus();
          }}
          onAdd={async (name) => {
            onAdd(name);
            return null;
          }}
        />
      )}
    </Field>
  );
}

function SingleSelect({
  className,
  label,
  addLabel,
  placeholder,
  options,
  value,
  onChange,
  onAdd,
}: {
  className?: string;
  label: string;
  addLabel: string;
  placeholder: string;
  options: Opt[];
  value: number | null;
  onChange: (v: number | null) => void;
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [adding, setAdding] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <Field
      label={label}
      htmlFor={id}
      className={className}
      action={<AddTrigger ref={triggerRef} label={addLabel} open={adding} onClick={() => setAdding((a) => !a)} />}
    >
      <Select
        portal
        id={id}
        placeholder="— keine —"
        searchable
        value={value == null ? "" : String(value)}
        onChange={(v) => onChange(v ? Number(v) : null)}
        options={[
          { value: "", label: "— keine —" },
          ...options.map((o) => ({ value: String(o.id), label: o.name })),
        ]}
      />
      {adding && (
        <AddOption
          placeholder={placeholder}
          onAdd={onAdd}
          onDone={() => {
            setAdding(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </Field>
  );
}

/** Suchbares Mehrfach-Select (Kategorie): Dropdown mit Suche + Chips über die
 *  gesamte Breite, plus „neu anlegen" über die Labelzeile. */
function CategorySelect({
  className,
  label,
  options,
  selected,
  onToggle,
  onAdd,
}: {
  className?: string;
  label: string;
  options: Opt[];
  selected: number[];
  onToggle: (id: number) => void;
  onAdd: (name: string) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const id = useId();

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
    <Field
      label={label}
      htmlFor={id}
      className={className}
      action={<AddTrigger ref={triggerRef} label="Neue Kategorie anlegen" open={adding} onClick={() => setAdding((a) => !a)} />}
    >
      <div ref={ref} className="relative">
        <button
          id={id}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-lg border border-strong bg-surface px-3 py-1.5 text-left text-sm text-primary shadow-xs transition-[border-color,box-shadow] duration-fast hover:border-neutral-400 focus:outline-none focus-visible:border-brand-500 focus-visible:shadow-focus ${open ? "border-brand-500 shadow-focus" : ""}`}
        >
          <span className="flex min-w-0 flex-wrap gap-1">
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
          <Icon
            icon={ChevronDown}
            size={16}
            className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
          />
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
      {adding && (
        <AddOption
          placeholder="Neue Kategorie …"
          onAdd={onAdd}
          onDone={() => {
            setAdding(false);
            triggerRef.current?.focus();
          }}
        />
      )}
    </Field>
  );
}

/** Dezenter Auslöser „+ Neu" rechts in der Labelzeile eines Auswahlfelds. */
function AddTrigger({
  ref,
  label,
  open,
  onClick,
}: {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-expanded={open}
      aria-label={label}
      title={label}
      className="inline-flex shrink-0 items-center gap-0.5 rounded text-small font-medium text-brand-700 transition-colors duration-fast hover:text-brand-800 hover:underline focus:outline-none focus-visible:shadow-focus"
    >
      <Icon icon={Plus} size={14} />
      Neu
    </button>
  );
}

/** Eingabezeile für einen neuen Auswahlwert; erscheint erst nach „+ Neu". */
function AddOption({
  placeholder,
  onAdd,
  onDone,
}: {
  placeholder: string;
  onAdd: (name: string) => Promise<string | null>;
  onDone: () => void;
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
    else {
      setName("");
      onDone();
    }
  }

  return (
    <div className="mt-2">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
            if (e.key === "Escape") {
              // Schließt nur die Eingabezeile, nicht den Dialog.
              e.preventDefault();
              e.stopPropagation();
              onDone();
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder.replace(/\s*…$/, "")}
          className="input min-w-0 flex-1"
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
