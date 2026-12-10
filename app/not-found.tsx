// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-app px-4 py-12">
      <div className="card flex w-full max-w-md flex-col items-center rounded-2xl p-8 text-center shadow-lg">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-sunken text-muted ring-1 ring-inset ring-subtle">
          <Icon icon={FileQuestion} size={24} />
        </span>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-primary">Seite nicht gefunden</h1>
        <p className="mt-2 text-sm text-secondary">
          Diese Seite wurde nicht gefunden. Vielleicht wurde sie verschoben, gelöscht oder du hast keinen Zugriff.
        </p>
        <p className="mt-2 rounded-full bg-sunken px-2.5 py-0.5 tabular-nums text-xs font-medium text-muted">
          Fehler 404
        </p>
        <Link href="/" className="btn-primary mt-6">
          Zur Startseite
        </Link>
      </div>
    </main>
  );
}
