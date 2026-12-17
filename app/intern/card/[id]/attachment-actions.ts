// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

"use server";

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { attachmentFolders, attachments, boards, cards, cardActivity } from "@/lib/db/schema";
import { requireUser } from "@/lib/auth";
import { canEditBoard, lockLiveBoardWriter } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { hasVisibleAttachmentField, isCardAttachmentVisible, isUserManagedAttachment } from "@/lib/card-attachment-visibility";
import { isPortalApplicationPdf } from "@/lib/application-portal/review";
import { organizationName } from "@/lib/attachment-organization";
import type { State } from "./actions";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, userActor } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";

function validId(id: unknown): id is number {
  return Number.isSafeInteger(id) && Number(id) > 0 && Number(id) <= 2_147_483_647;
}

async function access(cardId: number) {
  const user = await requireUser();
  if (!validId(cardId)) notFound();
  const [card] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
  if (!card || card.lockedAt) notFound();
  const [board] = await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId)));
  // Leih-Systemboards: Tracking-Karten werden über das Inventar verwaltet.
  if (!board || board.inventoryBoardId != null || !await canEditBoard(user, board)) notFound();
  return { user, card, visible: await getVisibleFieldKeys(board.id) };
}

/**
 * Unter der Kartensperre: Die Karte liegt noch auf demselben Board, ist nicht dauerhaft gesperrt
 * und die Person darf dort live schreiben (auch nach Deaktivierung/Herabstufung oder Übertrag).
 */
async function stillWritable(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], userId: number, boardId: number, current: { boardId: number; lockedAt: Date | null }, sessionVersion?: number) {
  return !current.lockedAt && !!(await lockLiveBoardWriter(tx, userId, current.boardId, boardId, sessionVersion));
}
const NOT_WRITABLE: State = { error: "Das Ticket kann nicht mehr bearbeitet werden. Bitte neu laden." };

export async function createAttachmentFolderAction(cardId: number, _prev: State, data: FormData): Promise<State> {
  const { user, card } = await access(cardId);
  const name = organizationName(data.get("name"));
  if (!name) return { error: "Bitte einen gültigen Ordnernamen eingeben (max. 120 Zeichen, keine Pfad- oder Sonderzeichen)." };
  const result = await db.transaction(async (tx): Promise<State> => {
    const [current] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, card.id))).for("update");
    if (!current) return { error: "Das Ticket wurde gelöscht." };
    if (!(await stillWritable(tx, user.id, card.boardId, current, user.sessionVersion))) return NOT_WRITABLE;
    const liveVisible = await getVisibleFieldKeys(current.boardId, tx);
    if (!hasVisibleAttachmentField(liveVisible)) return { error: "Auf diesem Board sind keine Dateifelder aktiviert." };
    const folders = await tx.select().from(attachmentFolders).where(trashAnd(activeRows.attachmentFolders, eq(attachmentFolders.cardId, card.id)));
    if (folders.some((f) => f.name.toLocaleLowerCase("de-DE") === name.toLocaleLowerCase("de-DE"))) {
      return { error: "Ein Ordner mit diesem Namen existiert bereits." };
    }
    const [folder] = await tx.insert(attachmentFolders).values({ cardId: card.id, name }).returning({ id: attachmentFolders.id });
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, card.id));
    await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "attachment_folder_created", detail: `Ordner erstellt: ${name}` });
    await logFileEvent(tx, { action: "folder_create", actor: userActor(user.id), cardId: card.id, boardId: current.boardId, fileTable: "attachments", folderId: folder.id, folderName: name });
    return { success: "Ordner erstellt." };
  });
  revalidatePath(`/intern/card/${card.id}`);
  return result;
}

export async function organizeAttachmentAction(cardId: number, attachmentId: number, _prev: State, data: FormData): Promise<State> {
  const { user, card } = await access(cardId);
  if (!validId(attachmentId)) notFound();
  const rawName = data.get("filename");
  const requestedName = organizationName(rawName);
  const rawFolder = data.get("folderId");
  const folderId = rawFolder === "" ? null : typeof rawFolder === "string" && /^\d+$/.test(rawFolder) ? Number(rawFolder) : NaN;
  if (typeof rawName !== "string") return { error: "Bitte einen Dateinamen eingeben." };
  if (folderId !== null && !validId(folderId)) return { error: "Bitte einen gültigen Zielordner auswählen." };
  // Prüfsumme außerhalb der Kartensperre (Protokoll, nur bei Altbestand von der Platte).
  const [preFile] = await db.select({ path: attachments.path }).from(attachments).where(and(eq(attachments.id, attachmentId), eq(attachments.cardId, card.id)));
  const hashes = await prehashStoredFiles(preFile ? [{ fileTable: "attachments", fileId: attachmentId, path: preFile.path }] : []);
  const result = await db.transaction(async (tx): Promise<State> => {
    const [currentCard] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, card.id))).for("update");
    if (!currentCard) return { error: "Das Ticket wurde gelöscht." };
    if (!(await stillWritable(tx, user.id, card.boardId, currentCard, user.sessionVersion))) return NOT_WRITABLE;
    // Feldsichtbarkeit live (die Board-Zeile ist FOR SHARE gesperrt).
    const visible = await getVisibleFieldKeys(card.boardId, tx);
    const [att] = await tx.select().from(attachments).where(trashAnd(activeRows.attachments, and(eq(attachments.id, attachmentId), eq(attachments.cardId, card.id)))).for("update");
    // Bescheid, frühere Fassungen und gesiegelte Antrags-PDFs behalten Namen und Ablage des Portal-Ablaufs.
    if (!att || !isCardAttachmentVisible(att, visible) || !isUserManagedAttachment(att) || await isPortalApplicationPdf(att.id, tx)) return { error: "Diese Datei ist nicht verfügbar." };
    // Moving a legacy upload must not require renaming its existing filename.
    const name = rawName === att.filename ? att.filename : requestedName;
    if (!name) return { error: "Bitte einen gültigen Dateinamen eingeben (max. 120 Zeichen, keine Pfad- oder Sonderzeichen)." };
    if ((data.has("originalFilename") && data.get("originalFilename") !== att.filename) ||
        (data.has("originalFolderId") && data.get("originalFolderId") !== String(att.folderId ?? ""))) {
      return { error: "Die Datei wurde inzwischen umbenannt oder verschoben. Bitte das Ticket neu laden." };
    }
    const extension = (filename: string) => filename.match(/\.[^.]+$/)?.[0].toLowerCase() ?? "";
    if (extension(name) !== extension(att.filename)) return { error: "Die Dateiendung muss erhalten bleiben." };
    const [folder] = folderId == null ? [] : await tx.select().from(attachmentFolders).where(trashAnd(activeRows.attachmentFolders, and(eq(attachmentFolders.id, folderId), eq(attachmentFolders.cardId, card.id))));
    if (folderId != null && !folder) return { error: "Der Zielordner gehört nicht zu diesem Ticket." };
    if (att.filename === name && att.folderId === folderId) return { success: "Keine Änderung erforderlich." };
    const [previousFolder] = att.folderId == null ? [] : await tx.select({ name: attachmentFolders.name }).from(attachmentFolders).where(and(eq(attachmentFolders.id, att.folderId), eq(attachmentFolders.cardId, card.id)));
    await tx.update(attachments).set({ filename: name, folderId }).where(eq(attachments.id, att.id));
    await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, card.id));
    const renamed = att.filename !== name, moved = att.folderId !== folderId;
    const where = (folderName: string | null | undefined) => folderName ?? "Hauptordner";
    await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "attachment_organized", detail: `Datei organisiert: ${describeCardFile(att)}${renamed ? ` · umbenannt in ${name}` : ""}${moved ? ` · verschoben von ${where(previousFolder?.name)} nach ${where(folder?.name)}` : ""}` });
    await logFileEvent(tx, { ...cardFileFields({ ...att, filename: name, folderId }), action: renamed && moved ? "rename_move" : renamed ? "rename" : "move", actor: userActor(user.id), boardId: currentCard.boardId,
      folderName: folder?.name ?? null, sha256: await knownFileSha(tx, "attachments", att.id, att.path, hashes),
      details: { ...(renamed ? { filenameBefore: att.filename, filenameAfter: name } : {}), ...(moved ? { folderBefore: att.folderId == null ? null : { id: att.folderId, name: previousFolder?.name ?? null }, folderAfter: folderId == null ? null : { id: folderId, name: folder?.name ?? null } } : {}) } });
    return { success: "Datei gespeichert." };
  });
  revalidatePath(`/intern/card/${card.id}`);
  return result;
}
