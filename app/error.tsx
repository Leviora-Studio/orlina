// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-app px-4 py-12">
      <div className="card flex w-full max-w-md flex-col items-center rounded-2xl p-8 text-center shadow-lg">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-danger-50 text-danger-600 ring-1 ring-inset ring-danger-200/80">
          <Icon icon={CircleAlert} size={24} />
        </span>
        <h1 className="mt-5 text-2xl font-bold tracking-tight text-primary">Etwas ist schiefgelaufen</h1>
        <p className="mt-2 text-sm text-secondary">
          Bitte versuche es erneut. Falls das Problem bestehen bleibt, wende dich
          an einen Administrator.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button onClick={reset} className="btn-primary">
            Erneut versuchen
          </button>
          <Link href="/intern" className="btn-secondary">
            Zur Startseite
          </Link>
        </div>
      </div>
    </main>
  );
}
