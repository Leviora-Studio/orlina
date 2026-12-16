// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { BookOpenText } from "lucide-react";
import type { User } from "@/lib/db/schema";
import { accessibleCashbooks } from "@/lib/cashbook/access";
import { Icon } from "@/components/ui/Icon";
import { Badge } from "@/components/ui/Badge";
import { SortableCardGrid } from "@/components/SortableCardGrid";
import { sortByPersonalOrder } from "@/lib/board-order";
import { reorderCashbooksAction } from "@/app/intern/actions";

/** Zugängliche Kassenbücher: neuestes Kalenderjahr zuerst, dann Name; die persönliche Reihenfolge hat Vorrang. */
export async function loadCashbookTiles(user: User) {
  return sortByPersonalOrder(
    "cashbook",
    user.id,
    (await accessibleCashbooks(user)).sort((a, b) => b.year - a.year || a.name.localeCompare(b.name, "de") || a.id - b.id),
  );
}

/** Sortierbare Kacheln der Kassenbücher (Übersicht und Startseite). */
export function CashbookGrid({ books }: { books: Awaited<ReturnType<typeof loadCashbookTiles>> }) {
  return <SortableCardGrid
        dndId="dnd-cashbooks"
        label="Deine Kassenbücher"
        action={reorderCashbooksAction}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        items={books.map((book) => ({ id: book.id, label: book.name, node: (
          <Link
            key={book.id}
            href={`/intern/kassenbuch/${book.id}`}
            className="card group flex h-full flex-col gap-3 p-5 transition-[border-color,box-shadow,transform] duration-fast group-hover:-translate-y-0.5 group-hover:border-brand-300/90 group-hover:shadow-md"
          >
            <div className="flex items-start gap-3 pr-8">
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
        ) }))}
      />;
}
