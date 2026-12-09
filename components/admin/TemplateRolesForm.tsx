// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useActionState, useState } from "react";
import { Select } from "@/components/Select";
import { saveTemplateRolesAction } from "@/app/vorlagen/boards/actions";
import { ROLE_LABELS, TEMPLATE_ROLES, type TemplateRole } from "@/lib/application-board-role-types";

type Column = { id: number; name: string; role: TemplateRole | null; isLockColumn: boolean; isReceiptTrigger: boolean; allowsAmendment: boolean };

/** Vorbelegte Spaltenrollen für Antragsboards, die aus dieser Vorlage entstehen. */
export function TemplateRolesForm({ templateId, columns }: { templateId: number; columns: Column[] }) {
  const [state, action, pending] = useActionState(saveTemplateRolesAction.bind(null, templateId), {} as { error?: string; success?: string });
  const [roles, setRoles] = useState<Record<TemplateRole, string>>(() => Object.fromEntries(TEMPLATE_ROLES.map((role) => [role, String(columns.find((column) => column.role === role)?.id ?? "")])) as Record<TemplateRole, string>);
  const options = [{ value: "", label: "Keine" }, ...columns.map((column) => ({ value: String(column.id), label: column.name }))];
  const checks = (name: string, label: string, key: "isLockColumn" | "isReceiptTrigger" | "allowsAmendment") => <fieldset disabled={pending}><legend className="label">{label}</legend><div className="grid gap-2 sm:grid-cols-2">{columns.map((column) => <label key={column.id} className="flex items-center gap-2 rounded-lg bg-slate-50 p-2 text-sm"><input type="checkbox" name={name} value={column.id} defaultChecked={column[key]} />{column.name}</label>)}</div></fieldset>;
  return <form action={action} noValidate onReset={(event) => event.preventDefault()} className="space-y-4">
    <p className="text-sm text-slate-600">Diese Rollen werden beim Erstellen eines Antragsboards vorgeschlagen und dort noch einmal bestätigt. Auf normalen Boards haben sie keine Wirkung.</p>
    <div className="grid gap-3 sm:grid-cols-2">{TEMPLATE_ROLES.map((role) => <div key={role}><label className="label">{ROLE_LABELS[role]}</label><Select name={role} value={roles[role]} onChange={(value) => setRoles({ ...roles, [role]: value })} options={options} /></div>)}</div>
    {checks("lock", "Sperrspalten", "isLockColumn")}
    {checks("receipt", "Quittungen einreichbar in", "isReceiptTrigger")}
    {checks("amendment", "Änderungseinreichung möglich in", "allowsAmendment")}
    <button className="btn-primary" disabled={pending}>Spaltenrollen speichern</button>
    {state.error && <p role="alert" className="text-sm text-red-700">{state.error}</p>}
    {state.success && <p role="status" className="text-sm text-green-700">{state.success}</p>}
  </form>;
}
