// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use client";

import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { Icon } from "@/components/ui/Icon";

export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-danger-50 text-danger-600">
        <Icon icon={CircleAlert} size={24} />
      </span>
      <h1 className="text-2xl font-bold text-primary">Etwas ist schiefgelaufen</h1>
      <p className="max-w-md text-sm text-secondary">
        Bitte versuche es erneut. Falls das Problem bestehen bleibt, wende dich
        an einen Administrator.
      </p>
      <div className="flex gap-2">
        <button onClick={reset} className="btn-primary">
          Erneut versuchen
        </button>
        <Link href="/intern" className="btn-secondary">
          Zur Startseite
        </Link>
      </div>
    </main>
  );
}
