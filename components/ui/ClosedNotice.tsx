// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { Lock } from "lucide-react";
import { Icon } from "@/components/ui/Icon";
import { formatDateTime } from "@/lib/dates";

/** Hinweis auf gesperrte bzw. archivierte Bereiche eines Haushaltsjahres (Migration 0119). */
export function ClosedNotice({ closedAt, archived, what }: { closedAt: Date | null; archived?: boolean; what: string }) {
  if (!closedAt && !archived) return null;
  return (
    <p role="status" className="flex gap-2.5 rounded-lg border border-locked-200 bg-locked-50 px-4 py-3 text-sm text-locked-800">
      <Icon icon={Lock} className="mt-0.5 shrink-0" />
      <span>
        <strong className="font-semibold">{archived ? "Archiviert:" : "Gesperrt:"}</strong>{" "}
        {what} ist{closedAt ? ` seit ${formatDateTime(closedAt)}` : ""} für das Haushaltsjahr gesperrt{archived ? " und liegt im Archiv" : ""}. Änderungen sind nicht mehr möglich.
      </span>
    </p>
  );
}
