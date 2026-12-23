// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";

import { useState, type FormEvent } from "react";
import { UsersRound } from "lucide-react";
import { changeAccessAction, grantAccessAction } from "@/app/intern/vorhaben/actions";
import { Avatar } from "@/components/Avatar";
import { Select } from "@/components/Select";
import { Icon } from "@/components/ui/Icon";
import { ACCESS_LEVEL_OPTIONS } from "@/lib/access-level";
import { useRoadmapAction } from "./use-roadmap-action";

export type AccessRow = { id: number; level: string; name: string; avatarUrl: string | null; group: boolean };
type Option = { value: string; label: string };

function GrantForm({ id, kind, options }: { id: number; kind: "user" | "group"; options: Option[] }) {
  const [subject, setSubject] = useState(""), [level, setLevel] = useState("read");
  const { pending, run } = useRoadmapAction();
  const label = kind === "user" ? "Person" : "Gruppe";
  function submit(event: FormEvent) {
    event.preventDefault();
    run(() => grantAccessAction(id, kind === "user" ? { userId: subject } : { groupId: subject }, level), { onSuccess: () => { setSubject(""); setLevel("read"); } });
  }
  return (
    <form onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_14rem_auto]">
      <div className="col-span-2 min-w-0 sm:col-span-1"><span className="label">{label} freigeben</span><Select portal ariaLabel={`${label} freigeben`} placeholder={`${label} wählen…`} searchable value={subject} onChange={setSubject} options={options} /></div>
      <div className="min-w-0"><span className="label">Zugriff</span><Select portal ariaLabel={`Zugriff für neue Freigabe (${label})`} value={level} onChange={setLevel} options={ACCESS_LEVEL_OPTIONS} /></div>
      <button type="submit" className="btn-primary" disabled={pending || !subject}>Freigeben</button>
    </form>
  );
}

export function RoadmapAccess({ id, rows, users, groups }: { id: number; rows: AccessRow[]; users: Option[]; groups: Option[] }) {
  const { pending, run } = useRoadmapAction();
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Mit „Lesend“ kann man das Vorhaben ansehen, duplizieren und als PDF speichern. Mit „Lesend und schreibend“ zusätzlich Ziele und Abschnitte bearbeiten und kommentieren. Bei mehreren Freigaben gilt die höchste. Admins sehen alle Vorhaben, auch nicht geteilte.</p>
      <GrantForm id={id} kind="user" options={users} />
      <GrantForm id={id} kind="group" options={groups} />
      <div className="space-y-2">
        {!rows.length && <p className="text-sm text-muted">Noch nicht geteilt.</p>}
        {rows.map((row) => (
          <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-subtle px-3.5 py-2.5">
            <span className="inline-flex min-w-0 flex-1 basis-40 items-center gap-2 text-sm">{row.group ? <Icon icon={UsersRound} className="text-muted" /> : <Avatar username={row.name} src={row.avatarUrl} size={22} />}<span className="min-w-0 break-words">{row.name}{row.group && " (Gruppe)"}</span></span>
            <div className="w-full sm:w-56"><Select portal ariaLabel={`Zugriff für ${row.name}`} value={row.level} disabled={pending} options={ACCESS_LEVEL_OPTIONS} onChange={(level) => run(() => changeAccessAction(id, row.id, level))} /></div>
            <button type="button" className="btn-secondary max-sm:flex-1" disabled={pending} aria-label={`Freigabe entfernen: ${row.name}`} onClick={() => run(() => changeAccessAction(id, row.id, "remove"))}>Entfernen</button>
          </div>
        ))}
      </div>
    </div>
  );
}
