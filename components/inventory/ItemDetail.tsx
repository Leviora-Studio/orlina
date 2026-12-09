// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Icon } from "@/components/ui/Icon";
import { Pencil, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { InventoryAttachment, InventoryLoan } from "@/lib/db/schema";
import type { InventoryItemView } from "@/lib/inventory-items";
import type { DefectView } from "@/lib/inventory-loans";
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
import { AvailabilityBadge } from "./AvailabilityBadge";
import { ItemAttachments } from "./ItemAttachments";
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
function fmtCents(c: number | null): string {
  if (c == null) return "—";
  return `${(c / 100).toFixed(2).replace(".", ",")} €`;
}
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
  item: InventoryItemView;
  boardName: string;
  visibleFields: string[];
  options: GroupedOpts;
  groupNames: string[];
  numberingEnabled: boolean;
  loans: InventoryLoan[];
  defects: DefectView[];
  attachments: Record<InventoryAttachmentKind, InventoryAttachment[]>;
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
    stamm.push({ label: "Inventarnummer", value: item.number || "—" });
  if (show("serial_number"))
    stamm.push({ label: "Seriennummer", value: item.serialNumber || "—" });
  if (show("condition"))
    stamm.push({
      label: "Zustand",
      value: (
        <span className="inline-flex items-center gap-2">
          <span
            className={`inline-flex h-6 items-center rounded-md px-2 text-xs font-medium ${conditionClass(item.condition)}`}
          >
            {conditionLabel(item.condition)}
          </span>
          {item.conditionNote && (
            <span className="text-xs text-slate-500">{item.conditionNote}</span>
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
  if (show("lendable"))
    stamm.push({
      label: "Entleihbar",
      value: item.lendable ? "ja" : "nein",
    });
  if (item.quantity > 1)
    stamm.push({ label: "Stückzahl", value: `${item.quantity} Stück` });
  if (show("availability") && item.condition === "active")
    stamm.push({
      label: "Verfügbarkeit",
      value:
        item.quantity > 1 ? (
          <span
            className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${
              item.availableQuantity > 0
                ? "bg-emerald-50 text-emerald-700"
                : "bg-slate-100 text-slate-500"
            }`}
          >
            {item.availableQuantity} von {item.quantity} verfügbar
          </span>
        ) : (
          <AvailabilityBadge
            availability={item.availability}
            until={item.activeUntil}
          />
        ),
    });
  if (show("price"))
    stamm.push({ label: "Einzelpreis", value: fmtCents(item.price) });
  if (show("purchase_date"))
    stamm.push({ label: "Kaufdatum", value: fmtDate(item.purchaseDate) || "—" });
  if (show("vendor"))
    stamm.push({ label: "Händler", value: item.vendor || "—" });

  return (
    <div className="mx-auto max-w-detail space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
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

      {/* Stammdaten */}
      {stamm.length > 0 && (
        <div className="card p-5">
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {stamm.map((s) => (
              <div key={s.label}>
                <dt className="text-xs font-medium text-muted">
                  {s.label}
                </dt>
                <dd className="mt-0.5 text-sm text-primary">{s.value}</dd>
              </div>
            ))}
          </dl>
          {show("notes") && item.notes && (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <dt className="text-xs text-muted">
                Notizen
              </dt>
              <dd className="whitespace-pre-wrap text-sm text-slate-700">
                {item.notes}
              </dd>
            </div>
          )}
        </div>
      )}

      {/* Mängel — bewusst über den Vorgängen */}
      <section className="card p-5">
        <h2 className="mb-3 text-base font-semibold text-primary">Mängel</h2>
        {canEdit && <form action={createDefectAction} className="mb-4 flex items-end gap-2">
          <input type="hidden" name="itemId" value={item.id} />
          <div className="flex-1">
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
          <p className="text-sm text-slate-500">Keine Mängel erfasst.</p>
        ) : (
          <ul className="space-y-1.5">
            {defects.map((d) => (
              <li
                key={d.id}
                className={`flex items-center justify-between gap-2 rounded border px-3 py-2 text-sm ${
                  d.resolvedAt
                    ? "border-slate-100 text-slate-400"
                    : "border-amber-200 bg-amber-50"
                }`}
              >
                <span>
                  <span className={d.resolvedAt ? "line-through" : ""}>
                    {d.description}
                  </span>
                  {d.resolvedAt && (
                    <span className="ml-1">
                      (behoben am {fmtDateTime(d.resolvedAt)})
                    </span>
                  )}
                  <span className="ml-1 block text-xs text-muted">
                    gemeldet von {d.creatorName ?? "—"} am{" "}
                    {fmtDateTime(d.createdAt)}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {canEdit && <form action={toggleDefectAction}>
                    <input type="hidden" name="defectId" value={d.id} />
                    <SubmitButton className="text-xs text-brand-600 hover:underline">
                      {d.resolvedAt ? "wieder öffnen" : "behoben"}
                    </SubmitButton>
                  </form>}
                  {canEdit && <form action={deleteDefectAction}>
                    <input type="hidden" name="defectId" value={d.id} />
                    <SubmitButton className="text-xs text-muted hover:text-red-600">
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
          <ul className="space-y-1.5">
            {loans.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/intern/inventar/loan/${l.id}`}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm transition hover:bg-slate-50 ${
                    PENDING.includes(l.status)
                      ? "border-blue-200 bg-blue-50/40"
                      : "border-slate-100"
                  }`}
                >
                  <span>
                    <strong>{l.borrower}</strong> · {period(l.startDate, l.endDate)}
                  </span>
                  <span
                    className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${loanStageClass(l.status)}`}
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
          <p className="text-sm text-slate-500">Noch keine Vorgänge.</p>
        )}

        {canEdit && <form
          action={createLoanAction}
          className="mt-4 space-y-3 rounded-lg border border-slate-200 p-3"
        >
          <input type="hidden" name="itemId" value={item.id} />
          <p className="text-sm font-medium">Manueller Entleihvorgang</p>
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
            <div>
              <label className="label">Von (Datum + Uhrzeit)</label>
              <input name="startDate" type="datetime-local" className="input" />
            </div>
            <div>
              <label className="label">Bis (Datum + Uhrzeit)</label>
              <input name="endDate" type="datetime-local" className="input" />
            </div>
            {item.quantity > 1 && (
              <div>
                <label className="label">Stückzahl</label>
                <input
                  name="quantity"
                  type="number"
                  min={1}
                  max={item.availableQuantity}
                  defaultValue={1}
                  className="input"
                />
                <p className="mt-1 text-xs text-slate-500">
                  {item.availableQuantity} von {item.quantity} verfügbar.
                </p>
              </div>
            )}
          </div>
          <SubmitButton
            className="btn-primary"
            disabled={item.quantity > 1 && item.availableQuantity <= 0}
          >
            Entleihen
          </SubmitButton>
        </form>}
      </section>

      {/* Kaufbelege */}
      <ItemAttachments
        canEdit={canEdit}
        itemId={item.id}
        attachments={attachments}
        hasCert={hasCert}
      />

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
