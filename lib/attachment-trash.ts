// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { TRASH_RETENTION_MS } from "@/lib/trash-retention";
import { access } from "node:fs/promises";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { PoolClient } from "pg";
import { db, pool, schema } from "@/lib/db";
import { attachments, cards, cardActivity, trashEntries, users, type User } from "@/lib/db/schema";
import { canAccessBoard, getBoardById } from "@/lib/authz";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible, isUserManagedAttachment } from "@/lib/card-attachment-visibility";
import { requireMutableCard } from "@/lib/card-freeze";
import { absPath } from "@/lib/attachments";
import { isDbId } from "@/lib/db-id";
import { TrashError } from "@/lib/trash-error";
import { BOARD_TRASH_ENTRY_MISSING, trashEntryBoardId } from "@/lib/card-trash";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, runAuditQuery, userActor, type FileActor, type FileAuditExecutor, type FileHashes } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
import { activeRows } from "@/lib/trash-visibility";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Attachment = typeof attachments.$inferSelect;
// Ein wiederhergestellter alter Bescheid erschiene sonst als aktueller, prüfbarer Antragsbescheid.
const PORTAL_ONLY_RESTORE_MESSAGE = "Antragsbescheide und frühere Antragsfassungen können nicht wiederhergestellt werden. Bitte den Bescheid neu erzeugen.";
export type AttachmentTrashContext = {
  boardId: number; cardId: number; cardTitle: string; cardNumber: string | null;
  attachment: Omit<Attachment, "uploadedAt"> & { uploadedAt: string };
};
export function attachmentTrashContext(value: unknown): AttachmentTrashContext {
  const context = value as AttachmentTrashContext | null;
  if (!context || !Number.isSafeInteger(context.boardId) || !Number.isSafeInteger(context.cardId) || !context.attachment || typeof context.attachment.path !== "string")
    throw new TrashError("Der Datei-Eintrag ist nicht verfügbar.");
  return context;
}

/** The caller already holds the card lock and checks its live write/field rights.
 * Snapshot the complete metadata and remove only the live reference atomically.
 * File bytes remain at their original path throughout the retention period. */
export async function stageAttachmentTrash(tx: Tx, cardId: number, attachmentId: number, userId: number | null, options: { audit?: boolean; actor?: FileActor; details?: Record<string, unknown>; hashes?: FileHashes } = {}) {
  const card = await requireMutableCard(tx, cardId);
  const [stored] = await tx.select({ file: attachments, uploadedAt: sql<string>`${attachments.uploadedAt}::text` }).from(attachments).where(and(eq(attachments.id, attachmentId), eq(attachments.cardId, cardId))).for("update");
  const file = stored?.file;
  if (!file) return;
  const context: AttachmentTrashContext = {
    boardId: card.boardId, cardId, cardTitle: card.title, cardNumber: card.number,
    attachment: { ...file, uploadedAt: stored.uploadedAt },
  };
  const deletedAt = new Date();
  const [entry] = await tx.insert(trashEntries).values({
    kind: "attachment", entityId: file.id, label: file.filename, deletedBy: userId,
    deletedAt, expiresAt: new Date(deletedAt.getTime() + TRASH_RETENTION_MS),
    context, cleanupPaths: [file.path],
  }).returning({ id: trashEntries.id });
  await tx.delete(attachments).where(eq(attachments.id, file.id));
  await tx.update(cards).set({ updatedAt: new Date() }).where(eq(cards.id, cardId));
  await tx.insert(cardActivity).values({ cardId, userId, type: "attachment_trashed", detail: `In den Papierkorb verschoben: ${describeCardFile(file)}` });
  // Ersetzen protokolliert selbst ein zusammenfassendes „replace"-Ereignis.
  if (options.audit !== false) await logFileEvent(tx, { ...cardFileFields(file), action: "trash", actor: options.actor ?? userActor(userId), boardId: card.boardId,
    sha256: await knownFileSha(tx, "attachments", file.id, file.path, options.hashes), details: { trashEntryId: entry.id, ...options.details } });
  return entry.id;
}

/** Shared by manual restore/purge. Board identity, active user, grants and hidden
 * attachment fields are checked independently of confirmation words. */
export async function authorizeAttachmentTrash(client: PoolClient, user: User, rawContext: unknown, boardId?: number) {
  const context = attachmentTrashContext(rawContext);
  if (boardId !== undefined && boardId !== context.boardId) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  const person = (await client.query("select role,is_active,is_system,session_version from users where id=$1 for share", [user.id])).rows[0];
  const live = { ...user, role: person?.role, isActive: person?.is_active } as User;
  const locked = (await client.query<{ id: number; inventory_board_id: number | null; closed_at: Date | null }>("select id,inventory_board_id,closed_at from boards where id=$1 and deleted_at is null for share", [context.boardId])).rows[0];
  if (!locked || !person?.is_active || person.is_system || person.session_version !== user.sessionVersion) throw new TrashError("Kein Schreibzugriff auf dieses Board.");
  if (locked.inventory_board_id != null) throw new TrashError("Leihvorgang-Dateien bitte über das Inventar verwalten.");
  if (locked.closed_at != null) throw new TrashError("Gesperrte oder archivierte Inhalte eines Haushaltsjahres können nicht geändert werden.");
  const txDb = drizzle(client, { schema });
  const board = await getBoardById(context.boardId, txDb);
  if (!board || !await canAccessBoard(live, board, "write", txDb)) throw new TrashError("Kein Schreibzugriff auf dieses Board.");
  // Wurde die Karte inzwischen auf ein anderes Board übertragen, gehört der Dateieintrag nicht mehr hierher.
  const cardRow = (await client.query<{ board_id: number }>("select board_id from cards where id=$1 for share", [context.cardId])).rows[0];
  if (cardRow && Number(cardRow.board_id) !== context.boardId) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  // Ausgeblendete Dateifelder: dieselbe Meldung wie für fehlende Einträge (kein Rückschluss).
  if (!isCardAttachmentVisible(context.attachment, await getVisibleFieldKeys(board.id, txDb))) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  return context;
}

export async function boardAttachmentTrash(user: User, boardId: number) {
  const board = await getBoardById(boardId);
  if (!board || !await canAccessBoard(user, board)) throw new TrashError("Kein Zugriff auf dieses Board.");
  const visible = await getVisibleFieldKeys(boardId);
  const rows = await db.select({ entry: trashEntries, name: users.name, username: users.username })
    .from(trashEntries).leftJoin(users, eq(users.id, trashEntries.deletedBy))
    .where(and(eq(trashEntries.kind, "attachment"), inArray(trashEntries.state, ["trashed", "purging"]), sql`${trashEntries.context}->>'boardId'=${String(boardId)}`))
    .orderBy(desc(trashEntries.deletedAt), desc(trashEntries.id));
  const result = [];
  for (const { entry, name, username } of rows) {
    const context = attachmentTrashContext(entry.context);
    if (!isCardAttachmentVisible(context.attachment, visible)) continue;
    const [card] = await db.select({ id: cards.id, title: cards.title, number: cards.number, lockedAt: cards.lockedAt }).from(cards).where(and(activeRows.cards, eq(cards.id, context.cardId), eq(cards.boardId, boardId)));
    // Deliberately return display metadata only, never paths or unfiltered JSON.
    result.push({ id: entry.id, filename: entry.label, deletedAt: entry.deletedAt, expiresAt: entry.expiresAt,
      state: entry.state, lastError: entry.lastError, deletedBy: name || username || "Nicht mehr verfügbar",
      cardId: card?.id ?? null, cardTitle: card?.title ?? context.cardTitle,
      cardNumber: visible.has("number") ? card ? card.number : context.cardNumber : null,
      locked: !!card?.lockedAt, restorable: !!card && !card.lockedAt && isUserManagedAttachment(context.attachment) && entry.state === "trashed" && entry.expiresAt > new Date(),
    });
  }
  return result;
}

export async function restoreBoardAttachment(user: User, boardId: number, id: number, confirmation: unknown) {
  if (typeof confirmation !== "string" || confirmation.trim() !== "WIEDERHERSTELLEN") throw new TrashError("Bitte WIEDERHERSTELLEN genau so eingeben.");
  if (!isDbId(boardId) || !isDbId(id)) throw new TrashError("Ungültiger Datei-Eintrag.");
  // Verify storage outside the transaction; all state/permissions are rechecked
  // under the entry lock, so a concurrent purge cannot create a dangling file.
  // Reihenfolge: eigenes Board, dann Zugehörigkeit des Eintrags (einheitliche Meldung für
  // fehlende/fremde Einträge), erst danach Art, Frist und Datei auf der Platte.
  const board = await getBoardById(boardId);
  if (!board || !await canAccessBoard(user, board, "write")) throw new TrashError("Kein Schreibzugriff auf dieses Board.");
  if (board.inventoryBoardId != null) throw new TrashError("Leihvorgang-Dateien bitte über das Inventar verwalten.");
  if (board.closedAt != null) throw new TrashError("Gesperrte oder archivierte Inhalte eines Haushaltsjahres können nicht geändert werden.");
  const [candidate] = await db.select().from(trashEntries).where(and(eq(trashEntries.id, id), eq(trashEntries.kind, "attachment")));
  if (!candidate || trashEntryBoardId(candidate.context) !== boardId) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  const initial = attachmentTrashContext(candidate.context);
  if (!isCardAttachmentVisible(initial.attachment, await getVisibleFieldKeys(boardId))) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
  if (!isUserManagedAttachment(initial.attachment)) throw new TrashError(PORTAL_ONLY_RESTORE_MESSAGE);
  try { await access(absPath(initial.attachment.path)); } catch { throw new TrashError("Die gespeicherte Datei fehlt. Wiederherstellung nicht möglich."); }
  const hashes = await prehashStoredFiles([{ fileTable: "attachments", fileId: initial.attachment.id, path: initial.attachment.path }]);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const entry = (await client.query("select * from trash_entries where id=$1 and kind='attachment' for update", [id])).rows[0];
    if (!entry || (entry.state === "trashed" && trashEntryBoardId(entry.context) !== boardId)) throw new TrashError(BOARD_TRASH_ENTRY_MISSING);
    if (entry.state !== "trashed") throw new TrashError("Die Datei liegt nicht mehr im Papierkorb.");
    if (new Date(entry.expires_at).getTime() <= Date.now()) throw new TrashError("Die Wiederherstellungsfrist von 30 Tagen ist abgelaufen.");
    const context = await authorizeAttachmentTrash(client, user, entry.context, boardId);
    const card = (await client.query("select * from cards where id=$1 and board_id=$2 and deleted_at is null for update", [context.cardId, boardId])).rows[0];
    if (!card) throw new TrashError("Die ursprüngliche Karte wurde gelöscht. Die Datei kann nicht wiederhergestellt werden.");
    if (card.locked_at) throw new TrashError("Die ursprüngliche Karte ist dauerhaft gesperrt. Eine Wiederherstellung würde ihre eingefrorenen Inhalte verändern.");
    const file = context.attachment;
    if (!isUserManagedAttachment(file)) throw new TrashError(PORTAL_ONLY_RESTORE_MESSAGE);
    if (file.kind !== "other" && (await client.query("select 1 from attachments where card_id=$1 and kind=$2", [card.id, file.kind])).rowCount) throw new TrashError("Dieser Dateibereich ist bereits belegt. Bitte die aktuelle Datei zuerst in den Papierkorb verschieben; es wird nichts überschrieben.");
    // Deleted folders are not recreated implicitly; restore at the card root.
    const folder = file.folderId == null ? null : (await client.query("select id from attachment_folders where id=$1 and card_id=$2", [file.folderId, card.id])).rows[0];
    const uploader = file.uploadedBy == null ? null : (await client.query("select id from users where id=$1", [file.uploadedBy])).rows[0];
    await client.query("insert into attachments(id,card_id,kind,upload_purpose,folder_id,filename,path,mime,size,uploaded_at,uploaded_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)", [file.id, card.id, file.kind, file.uploadPurpose, folder?.id ?? null, file.filename, file.path, file.mime, file.size, file.uploadedAt, uploader?.id ?? null]);
    await client.query("update cards set updated_at=now() where id=$1", [card.id]);
    await client.query("insert into card_activity(card_id,user_id,type,detail) values($1,$2,'attachment_restored',$3)", [card.id, user.id, `Aus dem Papierkorb wiederhergestellt: ${describeCardFile(file)}`]);
    await logFileEvent(client, { ...cardFileFields({ ...file, cardId: card.id, folderId: folder?.id ?? null }), action: "restore", actor: userActor(user.id), boardId,
      sha256: await knownFileSha(client, "attachments", file.id, file.path, hashes),
      details: { trashEntryId: id, ...(file.folderId != null && folder == null ? { folderBefore: file.folderId, folderAfter: null, note: "Ordner existiert nicht mehr; Datei liegt im Hauptordner." } : {}) } });
    await client.query("update trash_entries set state='restored',finished_at=now(),finished_by=$2,last_error=null,context='{}',cleanup_paths='[]' where id=$1", [id, user.id]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

/**
 * VOR einer direkten Kartenlöschung (ohne Papierkorb) und außerhalb jeder
 * Transaktion: Prüfsummen der aktiven Dateien und der Dateien im
 * Datei-Papierkorb dieser Karten (Protokoll, sonst Platte).
 */
export async function prehashCardFiles(cardIds: readonly number[]): Promise<FileHashes> {
  if (!cardIds.length) return new Map();
  const active = await db.select({ id: attachments.id, path: attachments.path }).from(attachments).where(inArray(attachments.cardId, [...cardIds]));
  const trashed = await db.select({ context: trashEntries.context }).from(trashEntries)
    .where(and(eq(trashEntries.kind, "attachment"), eq(trashEntries.state, "trashed"), inArray(sql<string>`${trashEntries.context}->>'cardId'`, cardIds.map(String))));
  const files = active.map((file) => ({ fileTable: "attachments" as const, fileId: file.id, path: file.path }));
  for (const { context } of trashed) {
    const file = (context as Partial<AttachmentTrashContext> | null)?.attachment;
    if (file && Number.isSafeInteger(file.id) && typeof file.path === "string") files.push({ fileTable: "attachments", fileId: file.id, path: file.path });
  }
  return prehashStoredFiles(files);
}

/**
 * Eine Karte wird direkt gelöscht (Leihvorgang/Gegenstand gelöscht), nicht über
 * den Papierkorb. Ihre Dateien im Datei-Papierkorb könnten danach nie mehr
 * wiederhergestellt werden: Jede erhält jetzt eine „purge"-Zeile, der Eintrag
 * wird abgeschlossen. MUSS in der Transaktion der Kartenlöschung laufen (vor dem
 * Löschen der Karte); gibt die Speicherpfade für das Entfernen nach dem Commit zurück.
 */
export async function finalizeCardFileTrash(exec: FileAuditExecutor, cardId: number, actor: FileActor, event: { itemId?: number | null; loanId?: number | null; reason: string }, hashes?: FileHashes): Promise<string[]> {
  const rows = await runAuditQuery(exec, sql`select id, context, cleanup_paths, deleted_at, expires_at from trash_entries where kind='attachment' and state='trashed' and context->>'cardId'=${String(cardId)} order by id for update`);
  const paths: string[] = [];
  for (const row of rows) {
    const context = attachmentTrashContext(row.context);
    const file = context.attachment;
    await logFileEvent(exec, { ...cardFileFields({ ...file, cardId }), itemId: event.itemId ?? null, loanId: event.loanId ?? null, action: "purge", actor,
      boardId: context.boardId, cardLabel: context.cardTitle, cardNumber: context.cardNumber, folderName: null,
      sha256: await knownFileSha(exec, "attachments", file.id, file.path, hashes),
      details: { trashEntryId: row.id, trigger: "card_deleted", reason: event.reason, deletedAt: row.deleted_at, expiresAt: row.expires_at } });
    paths.push(...(Array.isArray(row.cleanup_paths) ? row.cleanup_paths.filter((path): path is string => typeof path === "string") : []));
    await runAuditQuery(exec, sql`update trash_entries set state='purged', finished_at=now(), label='', context='{}', cleanup_paths='[]', last_error=null, finished_by=${actor.kind === "user" ? actor.userId : null}::int where id=${row.id as number}::int`);
  }
  return paths;
}
