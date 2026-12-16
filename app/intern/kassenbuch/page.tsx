// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { CashbookGrid, loadCashbookTiles } from "@/components/cashbook/CashbookGrid";

export default async function CashbookIndex() {
  const user = await requireUser();
  const books = await loadCashbookTiles(user);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="border-b border-subtle pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-primary">Kassenbuch</h1>
        <p className="mt-1 text-sm text-secondary">Anweisungen, Unterschriften, Buchungstage und Berichte je Kalenderjahr.{books.length > 1 && " Ziehe Kacheln am Griff, um deine Reihenfolge festzulegen."}</p>
      </div>
      {books.length > 0 && <CashbookGrid books={books} />}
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
