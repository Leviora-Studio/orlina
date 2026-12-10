// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { BookOpenText } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { accessibleCashbooks } from "@/lib/cashbook/access";
import { Icon } from "@/components/ui/Icon";
import { Badge } from "@/components/ui/Badge";

export default async function CashbookIndex() {
  const user = await requireUser();
  const books = await accessibleCashbooks(user);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="border-b border-subtle pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-primary">Kassenbuch</h1>
        <p className="mt-1 text-sm text-secondary">Anweisungen, Unterschriften, Buchungstage und Berichte je Kalenderjahr.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {books.map((book) => (
          <Link
            href={`/intern/kassenbuch/${book.id}`}
            key={book.id}
            className="card group flex flex-col gap-3 p-5 transition-[border-color,box-shadow,transform] duration-fast hover:-translate-y-0.5 hover:border-brand-300/90 hover:shadow-md"
          >
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200/70">
                <Icon icon={BookOpenText} size={20} />
              </span>
              <div className="min-w-0">
                <h2 className="break-words text-base font-semibold text-primary transition-colors group-hover:text-brand-700">
                  {book.name}
                </h2>
                <p className="mt-0.5 text-small font-medium tabular-nums text-brand-700">
                  Kalenderjahr {book.year}
                </p>
              </div>
            </div>
            <div className="mt-auto pt-1">
              <Badge tone={book.permission === "read" ? "neutral" : "brand"}>
                {book.permission === "office" ? "Büroablauf" : book.permission === "read" ? "Lesender Zugriff" : "Schreibender Zugriff"}
              </Badge>
            </div>
          </Link>
        ))}
      </div>
      {!books.length && (
        <div className="card px-6 py-10 text-center text-sm text-muted">
          Dir ist noch kein Kassenbuch freigegeben.
        </div>
      )}
      {user.role === "admin" && (
        <p className="text-sm text-muted">
          Neue Kassenbücher entstehen in der{" "}
          <Link href="/admin/jahre" className="font-medium text-link hover:underline">
            Jahre-Übersicht
          </Link>{" "}
          je Konto und Haushaltsjahr.
        </p>
      )}
    </div>
  );
}
