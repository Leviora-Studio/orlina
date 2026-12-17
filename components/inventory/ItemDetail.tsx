// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { DateTimeField } from "@/components/DateTimeField";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import { Pencil, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ClientInventoryAttachment } from "@/lib/inventory-attachment-kinds";
import type { InventoryItemView } from "@/lib/inventory-items";
import type { DisplayAvailability } from "@/lib/inventory-field-projection";

export type ClientInventoryItemDetail = Omit<
  InventoryItemView,
  | "condition"
  | "lendable"
  | "availability"
  | "availableQuantity"
  | "lentQuantity"
  | "loanStatusId"
  | "loanStatusName"
> & {
  condition: InventoryItemView["condition"] | null;
  lendable: boolean | null;
  availability: DisplayAvailability | null;
  availableQuantity: number | null;
  lentQuantity: number | null;
};
import type { DefectView, InternalInventoryLoan } from "@/lib/inventory-loans";
import {
  LOAN_STAGE_LABEL,
  loanStageClass,
} from "@/lib/inventory-loan-stage";
import {
  conditionClass,
  conditionLabel,
} from "@/lib/inventory-condition";
import type { InventoryAttachmentKind } from "@/lib/inventory-attachment-kinds";
import { SubmitButton } from "@/components/SubmitButton";
import { AvailabilityBadge, QuantityAvailabilityBadge } from "./AvailabilityBadge";
import { ItemAttachments } from "./ItemAttachments";
import { formatEuro } from "./table";
import {
  ItemFormModal,
  type GroupedOpts,
  type Opt,
} from "./ItemFormModal";
import {
  createDefectAction,
  createLoanAction,
  deleteDefectAction,
  toggleDefectAction,
} from "@/app/intern/inventar/item/[itemId]/actions";

type OptionKind = keyof GroupedOpts;

const LOAN_STAGE = LOAN_STAGE_LABEL;

function fmtDate(s: string | null): string | null {
  if (!s) return null;
  const [datePart, timePart] = s.split("T");
  const [y, m, d] = datePart.split("-");
  const date = d ? `${d}.${m}.${y}` : datePart;
  return timePart ? `${date}, ${timePart} Uhr` : date;
}
const fmtCents = formatEuro;
function fmtDateTime(d: Date | string | null): string {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
function period(start: string | null, end: string | null): string {
  const s = fmtDate(start);
  const e = fmtDate(end);
  if (s && e) return `${s} – ${e}`;
  if (s) return `ab ${s}`;
  if (e) return `bis ${e}`;
  return "ohne Zeitraum";
}

export function ItemDetail({
  item,
  boardName,
  visibleFields,
  options: initialOptions,
  groupNames,
  numberingEnabled,
  loans,
  defects,
  attachments,
  hasCert,
  canEdit = true,
}: {
  canEdit?: boolean;
  item: ClientInventoryItemDetail;
  boardName: string;
  visibleFields: string[];
  options: GroupedOpts;
  groupNames: string[];
  numberingEnabled: boolean;
  loans: InternalInventoryLoan[];
  defects: DefectView[];
  attachments: Record<InventoryAttachmentKind, ClientInventoryAttachment[]>;
  hasCert: boolean;
}) {
  const router = useRouter();
  const [options, setOptions] = useState<GroupedOpts>(initialOptions);
  const [editing, setEditing] = useState(false);

  const show = (k: string) => visibleFields.includes(k);
  const PENDING = ["requested", "contract_provided", "contract_signed"];
  const requests = loans.filter((l) => PENDING.includes(l.status));
  const openDefects = defects.filter((d) => !d.resolvedAt);

  function onOptionAdded(kind: OptionKind, opt: Opt) {
    setOptions((prev) => ({
      ...prev,
      [kind]: [...prev[kind], opt].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  }

  const stamm: { label: string; value: ReactNode }[] = [];
  if (show("number"))
    stamm.push({ label: "Inventarnummer", value: item.number ? <span className="tabular-nums">{item.number}</span> : "—" });
  if (show("serial_number"))
    stamm.push({ label: "Seriennummer", value: item.serialNumber ? <span className="tabular-nums">{item.serialNumber}</span> : "—" });
  if (show("condition") && item.condition)
    stamm.push({
      label: "Zustand",
      value: (
        <span className="inline-flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex h-6 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium ${conditionClass(item.condition)}`}
          >
            {conditionLabel(item.condition)}
          </span>
          {item.conditionNote && (
            <span className="text-xs text-muted">{item.conditionNote}</span>
          )}
        </span>
      ),
    });
  if (show("category"))
    stamm.push({
      label: "Kategorie",
      value: item.categoryNames.length ? (
        <span className="flex flex-wrap gap-1">
          {item.categoryNames.map((n) => (
            <span
              key={n}
              className="inline-flex h-6 items-center rounded-md bg-neutral-100 px-2 text-xs text-secondary"
            >
              {n}
            </span>
          ))}
        </span>
      ) : (
        "—"
      ),
    });
  if (show("location"))
    stamm.push({ label: "Standort", value: item.locationName || "—" });
  if (show("lendable") && item.lendable != null)
    stamm.push({
      label: "Entleihbar",
      value: item.lendable ? "ja" : "nein",
    });
  if (item.quantity > 1)
    stamm.push({ label: "Stückzahl", value: <span className="tabular-nums">{item.quantity} Stück</span> });
  if (show("availability") && item.availability != null)
    stamm.push({
      label: "Verfügbarkeit",
      value:
        item.quantity > 1 && item.availableQuantity != null ? (
          <QuantityAvailabilityBadge
            available={item.availableQuantity}
            total={item.quantity}
            availability={item.availability}
          />
        ) : (
          <AvailabilityBadge
            availability={item.availability}
            until={item.activeUntil}
          />
        ),
    });
  if (show("price"))
    stamm.push({ label: "Einzelpreis", value: <span className="tabular-nums">{fmtCents(item.price)}</span> });
  if (show("purchase_date"))
    stamm.push({ label: "Kaufdatum", value: fmtDate(item.purchaseDate) || "—" });
  if (show("vendor"))
    stamm.push({ label: "Händler", value: item.vendor || "—" });

  return (
    <div className="mx-auto max-w-detail space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Breadcrumbs className="mb-2" items={[{ label: "Inventar", href: "/intern/inventar" }, { label: boardName, href: `/intern/inventar/${item.boardId}` }, { label: item.name || "Gegenstand" }]} />
          <h1 className="flex flex-wrap items-center gap-2.5 text-2xl font-bold text-primary">
            {item.name || "(ohne Bezeichnung)"}
            {openDefects.length > 0 && (
              <span className="inline-flex h-6 items-center gap-1 rounded-md bg-warning-50 px-2 text-xs font-medium text-warning-800 ring-1 ring-inset ring-warning-200">
                <Icon icon={TriangleAlert} size={14} /> {openDefects.length} Mangel
              </span>
            )}
          </h1>
          {item.number && (
            <p className="mt-1 tabular-nums text-small text-muted">{item.number}</p>
          )}
        </div>
        {canEdit && <button
          type="button"
          onClick={() => setEditing(true)}
          className="btn-secondary"
        >
          <Icon icon={Pencil} />
          Bearbeiten
        </button>}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      {/* Stammdaten — Seitenleiste ab lg, mobil oben */}
      {stamm.length > 0 && (
        <aside className="card p-5 lg:sticky lg:top-6 lg:order-2">
          <h2 className="mb-4 text-base font-semibold text-primary">Angaben</h2>
          <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-1">
            {stamm.map((s) => (
              <div key={s.label} className="min-w-0">
                <dt className="text-xs font-medium text-muted">
                  {s.label}
                </dt>
                <dd className="mt-1 break-words text-sm text-primary">{s.value}</dd>
              </div>
            ))}
          </dl>
          {show("notes") && item.notes && (
            <dl className="mt-4 border-t border-subtle pt-3.5">
              <dt className="text-xs font-medium text-muted">
                Notizen
              </dt>
              <dd className="mt-1 whitespace-pre-wrap text-sm text-secondary">
                {item.notes}
              </dd>
            </dl>
          )}
        </aside>
      )}

      <div className="min-w-0 space-y-6">
      {/* Mängel — bewusst über den Vorgängen */}
      <section className="card p-5">
        <h2 className="mb-3 text-base font-semibold text-primary">Mängel</h2>
        {canEdit && <form action={createDefectAction} className="mb-4 flex flex-wrap items-end gap-2">
          <input type="hidden" name="itemId" value={item.id} />
          <div className="min-w-[12rem] flex-1">
            <label className="label">Mangel melden</label>
            <input
              name="description"
              className="input"
              required
              placeholder="z. B. Bein wackelt"
            />
          </div>
          <SubmitButton className="btn-primary">Melden</SubmitButton>
        </form>}

        {defects.length === 0 ? (
          <p className="text-sm text-muted">Keine Mängel erfasst.</p>
        ) : (
          <ul className="space-y-2">
            {defects.map((d) => (
              <li
                key={d.id}
                className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border px-3.5 py-2.5 text-sm ${
                  d.resolvedAt
                    ? "border-subtle text-muted"
                    : "border-warning-200 bg-warning-50/70"
                }`}
              >
                <span className="min-w-0">
                  <span className={d.resolvedAt ? "line-through" : "text-primary"}>
                    {d.description}
                  </span>
                  {d.resolvedAt && (
                    <span className="ml-1">
                      (behoben am {fmtDateTime(d.resolvedAt)})
                    </span>
                  )}
                  <span className="mt-0.5 block text-xs text-muted">
                    gemeldet von {d.creatorName ?? "—"} am{" "}
                    {fmtDateTime(d.createdAt)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {canEdit && <form action={toggleDefectAction}>
                    <input type="hidden" name="defectId" value={d.id} />
                    <SubmitButton className="btn-ghost btn-sm text-link">
                      {d.resolvedAt ? "wieder öffnen" : "behoben"}
                    </SubmitButton>
                  </form>}
                  {canEdit && <form action={deleteDefectAction}>
                    <input type="hidden" name="defectId" value={d.id} />
                    <SubmitButton className="btn-ghost btn-sm text-muted hover:text-danger-700">
                      löschen
                    </SubmitButton>
                  </form>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Entleih-Vorgänge — jede Anfrage/Entleihe ist ein aufklickbarer Vorgang */}
      <section className="card p-5">
        <h2 className="mb-3 text-base font-semibold text-primary">Entleih-Vorgänge</h2>

        {requests.length > 0 && (
          <p className="mb-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-900">
            {requests.length} offene{" "}
            {requests.length === 1 ? "Anfrage" : "Anfragen"} — zum Bearbeiten den
            Vorgang öffnen.
          </p>
        )}

        {loans.length > 0 ? (
          <ul className="space-y-2">
            {loans.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/intern/inventar/loan/${l.id}`}
                  className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border px-3.5 py-2.5 text-sm text-primary no-underline transition-colors duration-fast hover:border-strong hover:bg-surface-hover ${
                    PENDING.includes(l.status)
                      ? "border-brand-200 bg-brand-50/40"
                      : "border-subtle"
                  }`}
                >
                  <span className="min-w-0">
                    <strong className="font-semibold">{l.borrower}</strong>
                    <span className="text-secondary"> · <span className="tabular-nums">{period(l.startDate, l.endDate)}</span></span>
                  </span>
                  <span
                    className={`inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium ${loanStageClass(l.status)}`}
                  >
                    {l.status === "returned"
                      ? `zurück am ${fmtDateTime(l.returnedAt)}`
                      : LOAN_STAGE[l.status]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">Noch keine Vorgänge.</p>
        )}

        {canEdit && <form
          action={createLoanAction}
          className="mt-4 space-y-3 rounded-xl border border-subtle bg-sunken/40 p-4"
        >
          <input type="hidden" name="itemId" value={item.id} />
          <p className="text-sm font-semibold text-primary">Manueller Entleihvorgang</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Entleiher</label>
              <input
                name="borrower"
                className="input"
                required
                placeholder="Name"
              />
            </div>
            <div>
              <label className="label">Verwendungsort / Zweck</label>
              <input name="purpose" className="input" />
            </div>
            <DateTimeField name="startDate" label="Von (Datum + Uhrzeit)" />
            <DateTimeField name="endDate" label="Bis (Datum + Uhrzeit)" />
            {item.quantity > 1 && (
              <div>
                <label className="label">Stückzahl</label>
                <input
                  name="quantity"
                  type="number"
                  min={1}
                  max={item.availableQuantity ?? 0}
                  defaultValue={1}
                  className="input tabular-nums"
                />
                <p className="mt-1.5 text-xs text-muted">
                  {item.availableQuantity ?? 0} von {item.quantity} verfügbar.
                </p>
              </div>
            )}
          </div>
          <div className="flex justify-end">
            <SubmitButton
              className="btn-primary"
              disabled={item.quantity > 1 && (item.availableQuantity ?? 0) <= 0}
            >
              Entleihen
            </SubmitButton>
          </div>
        </form>}
      </section>

      {/* Kaufbelege */}
      <ItemAttachments
        canEdit={canEdit}
        itemId={item.id}
        attachments={attachments}
        hasCert={hasCert}
      />
      </div>
      </div>

      {canEdit && editing && (
        <ItemFormModal
          boardId={item.boardId}
          item={item}
          visibleFields={visibleFields}
          options={options}
          groupNames={groupNames}
          numberingEnabled={numberingEnabled}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            router.refresh();
          }}
          onOptionAdded={onOptionAdded}
        />
      )}
    </div>
  );
}
