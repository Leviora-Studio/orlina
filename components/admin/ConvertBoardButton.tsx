// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
"use client";
import { useRouter } from "next/navigation";
import { convertLegacyBoardAction } from "@/app/admin/antragsboards/actions";
import { ConfirmButton } from "@/components/ConfirmButton";

export function ConvertBoardButton({ boardId, boardName }: { boardId: number; boardName: string }) {
  const router = useRouter();
  return (
    <ConfirmButton
      action={async (confirmation) => {
        const result = await convertLegacyBoardAction(boardId, confirmation);
        // Seitenanfang mit dem Hinweis auf fehlende Pflichtspalten; ein Server-Redirect behielte die Scrollposition.
        if (!result.error) router.push(`/intern/board/${boardId}/einstellungen`);
        return result;
      }}
      label="In Antragsboard umwandeln"
      className="btn-secondary"
      title={`„${boardName}“ in ein Antragsboard umwandeln`}
      message="Das lässt sich nicht rückgängig machen. Karten, Spalten, Dateien, Beträge und Freigaben bleiben erhalten. Das automatische Wegräumen erledigter Karten („Done“) entfällt, und statt des freien Sitzungsdatums zeigt die Karte die verknüpfte Sitzung. Danach ordnest du in den Einstellungen die Pflichtspalten zu."
      confirmLabel="Umwandeln"
      requireTyped="UMWANDELN"
    />
  );
}
