// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import { notFound } from "next/navigation";
import { isDbId } from "@/lib/db-id";
import { makeFormGuard } from "@/lib/antispam";
import { getPublicInventoryBoardById, publicGroupsEnabled } from "@/lib/inventory-public";
import {
  getAvailableGroupUnits,
  getAvailableItemQuantity,
  getInventoryItemById,
  listInventoryGroupNames,
} from "@/lib/inventory-items";
import {
  PublicLoanRequestForm,
  type LoanRequestTarget,
} from "@/components/inventory/PublicLoanRequestForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ausleihe anfragen — Inventar" };

/**
 * Öffentliche Ausleih-Anfrage als EIGENE SEITE (kein Popup) — bewusst im
 * gleichen Aufbau wie „Antrag einreichen" (`app/page.tsx`).
 *
 * Ziel kommt aus der Query: `?group=<Obergruppe>` oder `?item=<id>`. Beides wird
 * hier serverseitig gegen das öffentliche Board geprüft — die Query ist
 * nutzerkontrolliert und darf nichts freischalten, was die Liste nicht zeigt.
 */
export default async function PublicLoanRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const board = await getPublicInventoryBoardById(Number(id));
  if (!board) notFound();

  const groupParam = typeof sp.group === "string" ? sp.group.trim() : "";
  const itemParam = typeof sp.item === "string" ? Number(sp.item) : NaN;

  let target: LoanRequestTarget;
  if (groupParam) {
    // Nur Obergruppen zulassen, die auch in der öffentlichen Liste stehen —
    // eine rein interne Gruppe darf hier nicht einmal ihre Existenz bestätigen.
    // Bei ausgeblendetem Obergruppen-Feld gibt es öffentlich keine Gruppen.
    if (!(await publicGroupsEnabled(board.id))) notFound();
    const groups = await listInventoryGroupNames(board.id, { publicOnly: true });
    if (!groups.includes(groupParam)) notFound();
    const { available } = await getAvailableGroupUnits(board.id, groupParam, 0);
    target = {
      kind: "group",
      name: groupParam,
      groupName: groupParam,
      itemId: null,
      available,
    };
  } else if (isDbId(itemParam)) {
    const item = await getInventoryItemById(itemParam);
    // Gegenstand muss zu DIESEM Board gehören und öffentlich sichtbar sein
    // (entleihbar + Zustand aktiv) — sonst wie „nicht vorhanden" behandeln.
    if (
      !item ||
      item.boardId !== board.id ||
      !item.lendable ||
      item.condition !== "active"
    ) {
      notFound();
    }
    target = {
      kind: item.quantity > 1 ? "bulk" : "single",
      name: item.name,
      groupName: null,
      itemId: item.id,
      available: await getAvailableItemQuantity(item.id),
    };
  } else {
    notFound();
  }

  // Zeitfallen-Token wie beim Antrags- und Feedback-Formular (Spam-Schutz).
  const guard = await makeFormGuard("inventory-request");

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <div className="mb-6">
        <BackLink href={`/inventar/${board.id}`}>{board.name}</BackLink>
        <h1 className="text-2xl font-bold text-primary">Ausleihe anfragen</h1>
      </div>
      <p className="mb-8 mt-2 max-w-prose text-base text-secondary">
        Du fragst <strong className="text-primary">{target.name}</strong> an.
        Nach dem Absenden erhältst du einen Link, über den du den Status
        verfolgen kannst.
      </p>

      {target.available === 0 ? (
        <div className="card px-6 py-10 text-center text-sm text-muted">
          Von diesem Gegenstand ist aktuell nichts verfügbar. Schau später noch
          einmal vorbei.
        </div>
      ) : (
        <div className="card p-5 sm:p-7">
          <PublicLoanRequestForm
            boardId={board.id}
            target={target}
            guard={guard}
          />
        </div>
      )}
    </main>
  );
}
