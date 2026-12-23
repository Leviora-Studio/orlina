// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import type { ActivityView } from "@/lib/roadmaps/model";

export function ActivityList({ entries, roadmapId }: { entries: ActivityView[]; roadmapId?: number }) {
  if (!entries.length) return <p className="text-sm text-muted">Noch keine Änderungen.</p>;
  return (
    <ol className="divide-y divide-subtle">
      {entries.map((entry) => (
        <li key={entry.id} className="py-2.5 first:pt-0 last:pb-0">
          {roadmapId != null && entry.goalTitle && (entry.goalId
            ? <Link href={`/intern/vorhaben/${roadmapId}/ziel/${entry.goalId}`} className="break-words text-sm font-medium text-primary hover:text-brand-700 hover:underline">{entry.goalTitle}</Link>
            : <span className="break-words text-sm font-medium text-secondary">{entry.goalTitle}</span>)}
          <p className="break-words text-sm text-secondary">{entry.detail}</p>
          <p className="mt-0.5 text-xs text-muted">{entry.person} · {entry.createdAt}</p>
        </li>
      ))}
    </ol>
  );
}
