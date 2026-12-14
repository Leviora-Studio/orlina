// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import { roleConfirmationWord } from "@/lib/confirmation";
import { Avatar } from "@/components/Avatar";
import { ConfirmButton } from "@/components/ConfirmButton";
import { setRoleAction, setUserActiveAction } from "@/app/admin/users/actions";

type Role = "admin" | "template_manager" | "user";

type UserLite = {
  id: number;
  username: string;
  name: string | null;
  email: string | null;
  role: Role;
  isActive: boolean;
  avatarPath: string | null;
};

const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin",
  template_manager: "Template-Verwalter",
  user: "Nutzer",
};

const ROLE_MESSAGE: Record<Role, string> = {
  admin:
    "Der Nutzer erhält volle Admin-Rechte (alle Boards, Gruppen, Templates, Standorte und Nutzerrollen).",
  template_manager:
    "Der Nutzer darf zusätzlich Board- und Finanz-Templates verwalten (sonst wie ein normaler Nutzer).",
  user: "Der Nutzer wird ein normaler Benutzer ohne Sonderrechte.",
};

export function UserRow({
  user,
  meId,
  adminCount,
}: {
  user: UserLite;
  meId: number;
  adminCount: number;
}) {
  const isSelf = user.id === meId;
  const isProtectedAdmin = user.role === "admin" && adminCount <= 1;
  const name = user.name ?? user.username;

  const targets = (["admin", "template_manager", "user"] as const).filter(
    (r) => r !== user.role,
  );

  return (
    <div className="card px-4 py-3">
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar
            username={name}
            src={user.avatarPath ? `/api/avatar/${user.id}` : null}
            size={36}
          />
          <div>
            <span className="font-semibold text-primary">{name}</span>
            <span className="ml-2 tabular-nums text-xs text-muted">{user.username}</span>
            <span className={`ml-2 inline-flex h-6 items-center rounded-md px-2 text-xs font-medium ring-1 ring-inset ${user.role === "admin" ? "bg-brand-50 text-brand-800 ring-brand-200" : "bg-neutral-50 text-neutral-700 ring-neutral-200"}`}>
              {ROLE_LABEL[user.role]}
            </span>
            {!user.isActive && (
              <span className="ml-2 inline-flex h-6 items-center rounded-md bg-warning-50 px-2 text-xs font-medium text-warning-800 ring-1 ring-inset ring-warning-200">
                inaktiv
              </span>
            )}
            {isSelf && <span className="ml-2 text-xs text-muted">(du)</span>}
            {user.email && (
              <div className="text-xs text-muted">{user.email}</div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-2 max-sm:[&>*]:grow sm:shrink-0 sm:flex-nowrap">
          {(!user.isActive || (!isSelf && !isProtectedAdmin)) && <ConfirmButton
            action={setUserActiveAction.bind(null,user.id,!user.isActive)}
            className={user.isActive ? "btn-danger-outline btn-sm" : "btn-secondary btn-sm"}
            label={user.isActive ? "Deaktivieren" : "Reaktivieren"}
            title={`„${name}“ ${user.isActive ? "deaktivieren" : "reaktivieren"}`}
            message={user.isActive ? "Der Zugriff auf Orlina wird gesperrt. Bestehende Browsersitzungen werden ungültig. Inhalte bleiben erhalten. Das SSO-Konto wird nicht verändert." : "Der Nutzer darf sich wieder über das SSO anmelden. Frühere Browsersitzungen werden nicht wieder freigeschaltet."}
            confirmLabel={user.isActive ? "Nutzer deaktivieren" : "Nutzer reaktivieren"}
            confirmClassName={user.isActive ? "btn-danger" : "btn-primary"}
            requireTyped={user.isActive?"DEAKTIVIEREN":"REAKTIVIEREN"}
          />}
          {targets.map((r) => {
            // Admin-Rechte abgeben (admin → andere Rolle) nur, wenn erlaubt.
            if (user.role === "admin" && (isSelf || isProtectedAdmin)) return null;
            const word = roleConfirmationWord(user.role, r);
            return (
              <ConfirmButton
                key={r}
                action={setRoleAction.bind(null, user.id, r)}
                className="btn-secondary btn-sm"
                label={`Zu ${ROLE_LABEL[r]}`}
                title={`„${name}" zu ${ROLE_LABEL[r]} machen`}
                message={ROLE_MESSAGE[r]}
                confirmLabel={`Zu ${ROLE_LABEL[r]} machen`}
                confirmClassName={word === "ENTZIEHEN" ? "btn-danger" : "btn-primary"}
                requireTyped={word}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}
