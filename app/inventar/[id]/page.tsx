// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { BackLink } from "@/components/ui/BackLink";
import { notFound } from "next/navigation";
import {
  getPublicBoardData,
  getPublicInventoryBoardById,
} from "@/lib/inventory-public";
import { PublicInventoryBoard } from "@/components/inventory/PublicInventoryBoard";
import { LiveRefresh } from "@/components/LiveRefresh";
import { PublicNav } from "@/components/PublicNav";

export const dynamic = "force-dynamic";

export default async function PublicInventoryBoardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const board = await getPublicInventoryBoardById(Number(id));
  if (!board) notFound();
  const { publicFields, items, options } = await getPublicBoardData(board.id);

  return (
    <main className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:pt-10">
      <LiveRefresh src={`/api/inventar/${board.id}/stream`} />
      <PublicNav current="inventar" />
      <BackLink href="/inventar">Inventar</BackLink>
      <h1 className="text-2xl font-bold tracking-tight text-primary">{board.name}</h1>
      {board.description && (
        <p className="mt-2 max-w-prose text-base text-secondary">{board.description}</p>
      )}

      <div className="mt-6">
        <PublicInventoryBoard
          boardId={board.id}
          publicFields={publicFields}
          items={items}
          options={options}
        />
      </div>
    </main>
  );
}
