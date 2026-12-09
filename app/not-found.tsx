// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-100 text-muted">
        <Icon icon={FileQuestion} size={24} />
      </span>
      <h1 className="mt-4 text-2xl font-bold text-primary">Seite nicht gefunden</h1>
      <p className="mt-1 max-w-sm text-sm text-secondary">Diese Seite wurde nicht gefunden. Vielleicht wurde sie verschoben, gelöscht oder du hast keinen Zugriff.</p>
      <p className="mt-1 tabular-nums text-small text-muted">Fehler 404</p>
      <Link href="/" className="btn-primary mt-6">
        Zur Startseite
      </Link>
    </main>
  );
}
