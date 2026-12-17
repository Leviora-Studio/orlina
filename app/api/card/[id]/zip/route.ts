// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { readFile, stat } from "node:fs/promises";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachmentFolders, attachments, cards } from "@/lib/db/schema";
import { getCurrentUser, reloadLiveUser } from "@/lib/auth";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { absPath, contentDisposition } from "@/lib/attachments";
import { ZIP_MAX_TOTAL_BYTES } from "@/lib/constants";
import { zipAsync } from "@/lib/zip";
import { allowReport, downloadZipSlots, REPORT_RATE_LIMIT_MESSAGE, ZIP_BUSY_MESSAGE } from "@/lib/reports/limits";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";
import { attachmentArchiveLayout } from "@/lib/attachment-organization";
import { parseApiId } from "@/lib/api";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Alle Anhänge einer Karte als ZIP (Dateiname = Antragsnummer, sonst Titel). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { id } = await params;
  const cardId = parseApiId(id);
  if (cardId == null) return new Response("Not found", { status: 404 });
  // Wie beim Vorgangs-ZIP: Rate-Limit je Person, bevor Dateien gelesen werden.
  if (!allowReport(user.id)) return new Response(REPORT_RATE_LIMIT_MESSAGE, { status: 429, headers: { "Retry-After": "60" } });

  const [card] = await db
    .select()
    .from(cards)
    .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
    .limit(1);
  // Fehlende, gelöschte und fremde Karten sind nicht unterscheidbar.
  if (!card) return new Response("Not found", { status: 404 });

  const board = await getBoardById(card.boardId);
  if (!board || !(await canAccessBoard(user, board))) {
    return new Response("Not found", { status: 404 });
  }

  const visible = await getVisibleFieldKeys(board.id);
  const atts = (
    await db
    .select()
    .from(attachments)
    .where(trashAnd(activeRows.attachments, eq(attachments.cardId, cardId)))
    .orderBy(asc(attachments.uploadedAt))
  ).filter((attachment) => isCardAttachmentVisible(attachment, visible));

  const folders = await db.select().from(attachmentFolders).where(trashAnd(activeRows.attachmentFolders, eq(attachmentFolders.cardId, cardId)));
  // Only include folders containing visible attachments; hidden fields stay hidden.
  const visibleFolders = folders.filter((folder) => atts.some((a) => a.folderId === folder.id));
  const layout = attachmentArchiveLayout(visibleFolders, atts);

  // Alles wird im Speicher gepackt: wenige gleichzeitige ZIPs und Gesamtgröße vor dem Lesen deckeln.
  const release = downloadZipSlots.tryAcquire(`user:${user.id}`);
  if (!release) return new Response(ZIP_BUSY_MESSAGE, { status: 503, headers: { "Retry-After": "30" } });
  try {
    const present: typeof layout.files = [];
    let total = 0;
    for (const entry of layout.files) {
      try {
        total += (await stat(absPath(entry.attachment.path))).size;
        present.push(entry);
      } catch {
        // Datei fehlt physisch — überspringen
      }
    }
    if (total > ZIP_MAX_TOTAL_BYTES) {
      return new Response("Die Dokumente sind zu groß für ein gemeinsames ZIP.", { status: 413 });
    }
    const files: { name: string; data: Buffer }[] = [];
    const packedIds: number[] = [];
    for (const { attachment: a, name } of present) {
      let data: Buffer;
      try {
        data = await readFile(absPath(a.path));
      } catch {
        continue; // Datei fehlt physisch — überspringen
      }
      // Wie beim Einzeldownload: veränderte Antrags-PDFs/Bescheide nie ausliefern.
      if (!(await verifyStoredApplicationPdf(a.id, data))) {
        return new Response(
          "Eine Datei ist beschädigt oder wurde verändert. Bitte die Administration informieren.",
          { status: 409 },
        );
      }
      files.push({ name, data });
      packedIds.push(a.id);
    }
    if (!files.length) {
      return new Response("Keine Dokumente vorhanden", { status: 404 });
    }

    const base =
      ((visible.has("number") ? card.number?.trim() : null) ||
        card.title?.trim() ||
        "Dokumente")
        .replace(/[\\/:*?"<>|\r\n]+/g, "_")
        .slice(0, 120) || "Dokumente";

    let zipBuf: Buffer;
    try {
      zipBuf = await zipAsync(files);
    } catch {
      return new Response("ZIP konnte nicht erstellt werden (zu groß).", {
        status: 413,
      });
    }
    // Live-Prüfung nach dem langsamen Lesen/Packen: Deaktivierung, entzogener Board-Zugriff,
    // verschobene/gelöschte Karte oder inzwischen ausgeblendete Anhangsfelder liefern kein ZIP mehr.
    const noStoreHeaders = {
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    };
    const liveUser = await reloadLiveUser(user);
    if (!liveUser) return new Response("Not found", { status: 404, headers: noStoreHeaders });
    const [liveCard] = await db
      .select({ id: cards.id, boardId: cards.boardId })
      .from(cards)
      .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
      .limit(1);
    const liveBoard = liveCard && liveCard.boardId === board.id ? await getBoardById(liveCard.boardId) : null;
    if (!liveCard || !liveBoard || !(await canAccessBoard(liveUser, liveBoard))) {
      return new Response("Not found", { status: 404, headers: noStoreHeaders });
    }
    const liveVisible = await getVisibleFieldKeys(liveBoard.id);
    const livePacked = await db
      .select({ id: attachments.id, kind: attachments.kind, uploadPurpose: attachments.uploadPurpose })
      .from(attachments)
      .where(trashAnd(activeRows.attachments, eq(attachments.cardId, cardId), inArray(attachments.id, packedIds)));
    if (livePacked.length !== packedIds.length || livePacked.some((a) => !isCardAttachmentVisible(a, liveVisible))) {
      return new Response("Not found", { status: 404, headers: noStoreHeaders });
    }
    return new Response(new Uint8Array(zipBuf.buffer as ArrayBuffer, zipBuf.byteOffset, zipBuf.byteLength), {
      headers: {
        ...noStoreHeaders,
        "Content-Type": "application/zip",
        "Content-Disposition": contentDisposition(`${base}.zip`, "attachment"),
        "Content-Length": String(zipBuf.length),
      },
    });
  } finally {
    release();
  }
}
