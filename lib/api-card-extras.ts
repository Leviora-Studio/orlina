// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { stageAttachmentTrash } from "@/lib/attachment-trash";
import { internalApiContext } from "@/lib/api-context";
import { cardFileFields, knownFileSha, logFileEvent, prehashStoredFiles, userActor } from "@/lib/file-audit";
import { describeCardFile } from "@/lib/file-audit-display";
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { openVerifiedFileStream } from "@/lib/file-stream";
import { NextResponse } from "next/server";
import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  accounts,
  priorities,
  cardAssignees,
  cardComments,
  cardActivity,
  users,
  attachments,
  boards,
  cards,
} from "@/lib/db/schema";
import { API_JSON_READ_TIMEOUT_MS, API_UPLOAD_READ_TIMEOUT_MS, apiError, parseApiId, readApiJson, revalidateApiWrite } from "@/lib/api";
import { resolveApiBoard, resolveApiCard } from "@/lib/api-access";
import { canConfigureBoardSettings, canEditBoard, canManageBoard, getBoardMemberUsers, lockLiveBoardWriter } from "@/lib/authz";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { expectedApplicationPdfSha256 } from "@/lib/application-portal/verify";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { apiHiddenActivityTypes, visibleActivityDetail, visibleCardNumber } from "@/lib/card-field-projection";
import { pagination } from "@/lib/api-query";
import { sanitizeMultiLine } from "@/lib/text";
import { createSlotLimiter } from "@/lib/concurrency";
import { readLimitedBody } from "@/lib/public-api";
import {
  absPath,
  contentDisposition,
  deleteStoredFile,
  fileResponseHeaders,
  saveAntragFile,
  validateUploadContent,
  nextReceiptIndex,
  receiptFileName,
} from "@/lib/attachments";
import {
  isCardAttachmentVisible,
  CARD_ATTACHMENT_FIELD,
} from "@/lib/card-attachment-visibility";
import {
  AUSWEIS_MIME,
  PDF_MIME,
  MAX_UPLOAD_BYTES,
  type AttachmentKind,
} from "@/lib/constants";

import { CardFrozenError } from "@/lib/card-freeze";
import { isPortalCard, PORTAL_FINANCE_REQUEST_MESSAGE, PortalFinanceRequestError } from "@/lib/application-portal/locked-fields";

export async function apiJson(req: Request, max = 1000000): Promise<unknown> {
  const result = await readLimitedBody(req, max, API_JSON_READ_TIMEOUT_MS);
  if (!result.ok) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(result.body));
  } catch {
    return undefined;
  }
}
export async function boardCatalog(
  req: Request,
  id: string,
  kind: "users" | "accounts" | "priorities",
) {
  const r = await resolveApiBoard(req, id);
  if (r instanceof NextResponse) return r;
  const visible = await getVisibleFieldKeys(r.board.id);
  if (kind === "users") {
    if (!visible.has("assignee") && !visible.has("creator"))
      return apiError(400, "Nutzerfelder sind auf diesem Board deaktiviert.");
    const p = pagination(req, ["q"]),
      q =
        new URL(req.url).searchParams.get("q")?.trim().toLocaleLowerCase() ??
        "";
    if (!p.success || q.length > 200)
      return apiError(400, "Ungültige Suchparameter.");
    // Vollständiges Mitgliederverzeichnis (inkl. globaler Admins) nur wie im Web mit
    // aktivem Verwaltungs- oder Schreibrecht auf einem offenen Board und scope=write.
    // Nur-Lesende, Archiv-Lesende und scope=read-Tokens sehen ausschließlich Personen,
    // die bereits auf sichtbaren Karten dieses Boards als Ersteller/Zuständige erscheinen.
    const canListDirectory =
      r.ctx.scope === "write" &&
      r.board.closedAt == null &&
      ((await canConfigureBoardSettings(r.ctx.user, r.board)) ||
        (await canEditBoard(r.ctx.user, r.board)));
    let candidateUsers: { id: number; username: string; name: string | null }[];
    if (canListDirectory) {
      candidateUsers = await getBoardMemberUsers(r.board);
    } else {
      const ids = new Set<number>();
      if (visible.has("creator")) {
        const creators = await db
          .selectDistinct({ id: cards.creatorUserId })
          .from(cards)
          .where(trashAnd(activeRows.cards, eq(cards.boardId, r.board.id)));
        for (const row of creators) if (row.id != null) ids.add(row.id);
      }
      if (visible.has("assignee")) {
        const assigned = await db
          .selectDistinct({ id: cardAssignees.userId })
          .from(cardAssignees)
          .innerJoin(cards, eq(cards.id, cardAssignees.cardId))
          .where(trashAnd(activeRows.cards, eq(cards.boardId, r.board.id)));
        for (const row of assigned) ids.add(row.id);
      }
      candidateUsers = ids.size
        ? await db
            .select({ id: users.id, username: users.username, name: users.name })
            .from(users)
            .where(and(inArray(users.id, [...ids]), eq(users.isActive, true), eq(users.isSystem, false)))
        : [];
    }
    const all = candidateUsers
      .filter(
        (u) =>
          !q || `${u.name ?? ""} ${u.username}`.toLocaleLowerCase().includes(q),
      )
      .sort((a, b) => a.id - b.id);
    const { limit, offset } = p.data;
    return NextResponse.json({
      users: all
        .slice(offset, offset + limit)
        .map((u) => ({ id: u.id, username: u.username, name: u.name })),
      pagination: { limit, offset, hasMore: all.length > offset + limit },
    });
  }
  if (!visible.has(kind === "accounts" ? "account" : "priority"))
    return apiError(400, "Dieses Feld ist auf dem Board deaktiviert.");
  // Nur die Konten, die Schreibaufrufe auf diesem Board annehmen (Kontoauswahl des
  // Boards, sonst Konten seines Haushaltsjahres; null = keine Einschränkung).
  const allowedAccounts = kind === "accounts" ? await boardAllowedAccountIds(r.board) : null;
  return NextResponse.json(
    kind === "accounts"
      ? {
          accounts: allowedAccounts?.length === 0 ? [] : await db
            .select({
              id: accounts.id,
              name: accounts.name,
              position: accounts.position,
            })
            .from(accounts).where(trashAnd(activeRows.accounts, allowedAccounts ? inArray(accounts.id, allowedAccounts) : undefined))
            .orderBy(asc(accounts.position), asc(accounts.id)),
        }
      : {
          priorities: await db
            .select({
              id: priorities.id,
              label: priorities.label,
              color: priorities.color,
              position: priorities.position,
            })
            .from(priorities).where(activeRows.priorities)
            .orderBy(asc(priorities.position), asc(priorities.id)),
        },
  );
}

export const commentSchema = z
  .object({
    body: z
      .string()
      .transform(sanitizeMultiLine)
      .pipe(z.string().min(1).max(5000)),
  })
  .strict();
export async function commentsApi(
  req: Request,
  id: string,
  commentId?: string,
) {
  const r = await resolveApiCard(req, id, req.method !== "GET");
  if (r instanceof NextResponse) return r;
  if (req.method === "GET") {
    const p = pagination(req);
    if (!p.success) return apiError(400, "Ungültige Pagination.");
    const { limit, offset } = p.data;
    const rows = await db
      .select({
        id: cardComments.id,
        body: cardComments.body,
        userId: cardComments.userId,
        authorName: users.name,
        authorUsername: users.username,
        createdAt: cardComments.createdAt,
      })
      .from(cardComments)
      .leftJoin(users, eq(users.id, cardComments.userId))
      .where(eq(cardComments.cardId, r.card.id))
      .orderBy(desc(cardComments.id))
      .limit(limit + 1)
      .offset(offset);
    return NextResponse.json({
      comments: rows.slice(0, limit),
      pagination: { limit, offset, hasMore: rows.length > limit },
    });
  }
  let parsed: ReturnType<typeof commentSchema.safeParse> | null = null;
  if (req.method !== "DELETE") {
    // Zu große Bodies ergeben 413 (wie alle JSON-Endpunkte), nicht 400.
    const body = await readApiJson(req, 40000);
    if (!body.ok) return body.response;
    parsed = commentSchema.safeParse(body.body);
  }
  if (parsed && !parsed.success)
    return apiError(400, "Kommentar muss 1 bis 5000 Zeichen enthalten.");
  // Zugangsdaten nach dem Body erneut prüfen (Widerruf/Deaktivierung während des Uploads).
  const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
  if (ctx instanceof NextResponse) return ctx;
  try { return await db.transaction(async tx => {
    const [locked] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, r.card.id))).for("update");
    if (!locked) return apiError(404, "Karte nicht gefunden.");
    // Rechte und Token-Board gelten für das geprüfte Board, nicht für ein Ziel eines Jahresübertrags.
    if (locked.boardId !== r.board.id) return apiError(409, "Die Karte wurde zwischenzeitlich verschoben. Bitte neu laden.");
    // Person und Board unter Sperre live: Deaktivierung, Herabstufung oder entzogene Freigabe wirken sofort.
    const live = await lockLiveBoardWriter(tx, ctx.user.id, locked.boardId, r.board.id);
    if (!live) return apiError(403, "Nur lesender Board-Zugriff.");
    if (locked.lockedAt) throw new CardFrozenError();
    if (req.method === "POST" && parsed?.success) {
      const [comment] = await tx
        .insert(cardComments)
        .values({
          cardId: r.card.id,
          userId: live.user.id,
          body: parsed.data.body,
        })
        .returning();
      return NextResponse.json({ comment }, { status: 201 });
    }
    const cid = parseApiId(commentId ?? "");
    if (!cid) return apiError(404, "Kommentar nicht gefunden.");
    const [comment] = await tx
      .select()
      .from(cardComments)
      .where(and(eq(cardComments.id, cid), eq(cardComments.cardId, r.card.id)));
    if (!comment) return apiError(404, "Kommentar nicht gefunden.");
    // Editing is author-only; deletion follows the existing author/board-manager rule.
    if (
      comment.userId !== live.user.id &&
      (req.method !== "DELETE" || !(await canManageBoard(live.user, live.board, tx)))
    )
      return apiError(403, "Keine Berechtigung für diesen Kommentar.");
    if (req.method === "DELETE") {
      await tx
        .delete(cardComments)
        .where(and(eq(cardComments.id, cid), eq(cardComments.cardId, r.card.id)));
      return NextResponse.json({ ok: true });
    }
    if (!parsed?.success) return apiError(400, "Ungültiger Kommentar.");
    const [updated] = await tx
      .update(cardComments)
      .set({ body: parsed.data.body })
      .where(
        and(eq(cardComments.id, cid), eq(cardComments.userId, live.user.id)),
      )
      .returning();
    return updated
      ? NextResponse.json({ comment: updated })
      : apiError(404, "Kommentar nicht gefunden.");
  }); } catch (error) {
    if (error instanceof CardFrozenError) return apiError(409, error.message);
    throw error;
  }
}

export async function activityApi(req: Request, id: string) {
  const r = await resolveApiCard(req, id);
  if (r instanceof NextResponse) return r;
  const p = pagination(req);
  if (!p.success) return apiError(400, "Ungültige Pagination.");
  const { limit, offset } = p.data;
  const visible = await getVisibleFieldKeys(r.board.id);
  const rows = await db
    .select()
    .from(cardActivity)
    .where(trashAnd(activeRows.cardActivity, eq(cardActivity.cardId, r.card.id), notInArray(cardActivity.type, apiHiddenActivityTypes(visible))))
    .orderBy(desc(cardActivity.id))
    .limit(limit + 1)
    .offset(offset);
  const activity = rows.slice(0, limit).map((row) => ({
    id: row.id,
    userId: row.userId,
    type: row.type,
    createdAt: row.createdAt,
    detail: visibleActivityDetail(row, visible, r.board.isApplicationBoard, true),
  }));
  return NextResponse.json({
    activity,
    pagination: { limit, offset, hasMore: rows.length > limit },
  });
}

function attachmentMetadata(a: typeof attachments.$inferSelect) {
  return {
    id: a.id,
    cardId: a.cardId,
    kind: a.kind,
    uploadPurpose: a.uploadPurpose,
    filename: a.filename,
    mime: a.mime,
    size: a.size,
    uploadedAt: a.uploadedAt,
    uploadedBy: a.uploadedBy,
    downloadPath: `/api/v1/cards/${a.cardId}/attachments/${a.id}`,
  };
}

/** Das Anhangfeld wurde während des Uploads deaktiviert. */
export class AttachmentFieldHiddenError extends Error {
  constructor() {
    super("Anhangfeld ist deaktiviert.");
  }
}

/** Shared file writer. Disk operations happen outside the card lock. */
export async function storeApiAttachment(
  cardId: number,
  userId: number,
  kind: AttachmentKind,
  file: File,
  purpose?: "receipt",
  source: "api" | "mcp" = "api",
  /** Board, für das Rechte und Felder geprüft wurden; eine inzwischen verschobene Karte wird abgewiesen. */
  expectedBoardId?: number,
) {
  const saved = await saveAntragFile(cardId, file);
  // Prüfsummen einer ersetzten Slot-Datei außerhalb der Kartensperre ermitteln.
  const hashes = kind === "other" ? undefined : await prehashStoredFiles((await db.select({ id: attachments.id, path: attachments.path }).from(attachments)
    .where(and(eq(attachments.cardId, cardId), eq(attachments.kind, kind)))).map((old) => ({ fileTable: "attachments" as const, fileId: old.id, path: old.path })));
  let result: typeof attachments.$inferSelect;
  try {
    result = await db.transaction(async (tx) => {
      const [card] = await tx
        .select()
        .from(cards)
        .where(trashAnd(activeRows.cards, eq(cards.id, cardId)))
        .for("update");
      if (!card) throw new Error("Card removed");
      if (expectedBoardId != null && card.boardId !== expectedBoardId) throw new Error("Card moved");
      // Während des (langsamen) Uploads können Konto, Schreibrecht oder Feldkonfiguration
      // geändert worden sein: unter der Kartensperre live prüfen. Die Board-Zeile (FOR SHARE)
      // serialisiert mit Änderungen der Kartenfelder.
      const [liveUser] = await tx.select().from(users).where(eq(users.id, userId)).for("share");
      const [liveBoard] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, card.boardId))).for("share");
      if (!liveUser?.isActive || !liveBoard || !(await canEditBoard(liveUser, liveBoard, tx))) throw new Error("Write access revoked");
      const visible = await getVisibleFieldKeys(card.boardId, tx);
      if (!visible.has(purpose === "receipt" ? "receipts" : CARD_ATTACHMENT_FIELD[kind])) throw new AttachmentFieldHiddenError();
      if (card.lockedAt && purpose !== "receipt") throw new CardFrozenError();
      if (purpose === "receipt" && kind !== "other") throw new Error("Receipt requires other slot");
      // Portal-Karten: Den Finanzantrag-Slot belegt nur das erzeugte Antrags-PDF (auch während es noch entsteht).
      if (kind === "finance_request" && await isPortalCard(cardId, tx)) throw new PortalFinanceRequestError();
      let filename = saved.filename;
      if (purpose === "receipt") {
        const existing = await tx.select({ filename: attachments.filename }).from(attachments).where(trashAnd(activeRows.attachments, eq(attachments.cardId, cardId)));
        const number = visibleCardNumber(card.number, visible);
        filename = receiptFileName(number, nextReceiptIndex(number, existing.map(a => a.filename)), saved.filename, saved.mime);
      }
      let folderId: number | null = null;
      const replaced: Record<string, unknown>[] = [];
      if (kind !== "other") {
        const old = await tx.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, kind)));
        folderId = old[0]?.folderId ?? null;
        for (const file of old) {
          const before = { fileId: file.id, filename: file.filename, size: file.size, mime: file.mime, sha256: await knownFileSha(tx, "attachments", file.id, file.path, hashes) };
          const trashEntryId = await stageAttachmentTrash(tx, cardId, file.id, userId, { audit: false });
          replaced.push({ ...before, trashEntryId });
        }
      }
      const [att] = await tx
        .insert(attachments)
        .values({
          cardId,
          kind,
          filename,
          ...(purpose ? { uploadPurpose: purpose } : {}),
          folderId,
          path: saved.relPath,
          mime: saved.mime,
          size: saved.size,
          uploadedBy: userId,
        })
        .returning();
      await tx
        .update(cards)
        .set({ updatedAt: new Date() })
        .where(eq(cards.id, cardId));
      await tx.insert(cardActivity).values({
        cardId,
        userId,
        type: "attachment_added",
        detail: `${replaced.length ? "Datei ersetzt" : purpose === "receipt" ? "Quittung hinzugefügt" : "Datei hinzugefügt"} (${source === "mcp" ? "MCP" : "API"}): ${describeCardFile(att)}${replaced.length ? ` (vorher: ${replaced.map((r) => r.filename).join(", ")})` : ""}`,
      });
      await logFileEvent(tx, { ...cardFileFields(att), action: replaced.length ? "replace" : "upload", actor: userActor(userId), boardId: card.boardId, sha256: saved.sha256,
        details: { source, ...(filename !== saved.filename ? { originalFilename: saved.filename } : {}), ...(replaced.length ? { before: replaced.length === 1 ? replaced[0] : replaced } : {}) } });
      return att;
    });
  } catch (e) {
    await deleteStoredFile(saved.relPath);
    throw e;
  }
  return result;
}

/** Antragsportal: Bescheid und frühere Fassungen gehören nicht zum externen API-Vertrag. */
export const STORED_FILE_MODIFIED_MESSAGE = "Die Datei ist beschädigt oder wurde verändert. Bitte die Administration informieren.";
const PORTAL_ONLY_KINDS = new Set<string>(["decision", "previous_version"]);

export async function resolveApiAttachment(req: Request, id: string, attachmentId: string) {
  const r = await resolveApiCard(req, id);
  if (r instanceof NextResponse) return r;
  const aid = parseApiId(attachmentId);
  if (!aid) return apiError(404, "Anhang nicht gefunden.");
  const [attachment] = await db.select().from(attachments)
    .where(trashAnd(activeRows.attachments, and(eq(attachments.id, aid), eq(attachments.cardId, r.card.id))));
  const visible = await getVisibleFieldKeys(r.board.id);
  if (!attachment || !isCardAttachmentVisible(attachment, visible) || PORTAL_ONLY_KINDS.has(attachment.kind))
    return apiError(404, "Anhang nicht gefunden.");
  return { ...r, attachment };
}

/** Begrenzt gleichzeitige bis zu 25 MiB große REST-Anhänge im Speicher (MCP hat eigene Slots). */
export const apiAttachmentUploadSlots = createSlotLimiter({ global: 2, perKey: 1 });
export const apiAttachmentDownloadSlots = createSlotLimiter({ global: 4, perKey: 2 });

/** Liest und parst multipart/form-data; der Rohpuffer wird danach freigegeben, bevor gespeichert wird. */
async function readAttachmentForm(req: Request): Promise<FormData | NextResponse> {
  const raw = await readLimitedBody(req, MAX_UPLOAD_BYTES + 65536, API_UPLOAD_READ_TIMEOUT_MS);
  if (!raw.ok) {
    return apiError(
      raw.reason === "too_large" ? 413 : 400,
      "Upload zu groß oder unlesbar.",
    );
  }
  try {
    return await new Request(req.url, {
      method: "POST",
      headers: { "content-type": req.headers.get("content-type") ?? "" },
      body: raw.body,
    }).formData();
  } catch {
    return apiError(
      400,
      "multipart/form-data mit file und kind erforderlich.",
    );
  }
}

export async function attachmentsApi(
  req: Request,
  id: string,
  attachmentId?: string,
) {
  if (req.method === "GET" && attachmentId) {
    const resolved = await resolveApiAttachment(req, id, attachmentId);
    if (resolved instanceof NextResponse) return resolved;
    const release = apiAttachmentDownloadSlots.tryAcquire(`user:${resolved.ctx.user.id}`);
    if (!release) {
      return NextResponse.json(
        { error: "Gerade werden zu viele Anhänge heruntergeladen. Bitte kurz warten und erneut versuchen." },
        { status: 503, headers: { "Retry-After": "15" } },
      );
    }
    // Slot bleibt belegt, bis der Response-Stream endet, abbricht oder geschlossen wird.
    let handedOff = false;
    try {
      const a = resolved.attachment;
      // Antragsportal: gesiegelte Antrags-PDFs und Bescheide wie im Web gegen ihre Prüfsumme prüfen.
      const expectedSha = await expectedApplicationPdfSha256(a.id);
      if (expectedSha === "invalid") {
        return apiError(409, STORED_FILE_MODIFIED_MESSAGE);
      }
      handedOff = true;
      const opened = await openVerifiedFileStream(absPath(a.path), {
        expectedSha256: expectedSha === "none" ? undefined : expectedSha,
        release,
        signal: req.signal,
      });
      if (!opened.ok) {
        return opened.reason === "checksum_mismatch"
          ? apiError(409, STORED_FILE_MODIFIED_MESSAGE)
          : apiError(404, "Datei nicht gefunden.");
      }
      return new Response(opened.stream, {
        headers: {
          // Nur PDF/PNG/JPEG mit eigenem Typ, alles andere als Binärdaten; immer als Download.
          "Content-Type": fileResponseHeaders(a.mime, a.filename)["Content-Type"],
          "Content-Disposition": contentDisposition(a.filename),
          "Content-Length": String(opened.size),
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } finally {
      if (!handedOff) release();
    }
  }
  const r = await resolveApiCard(req, id, req.method === "POST");
  if (r instanceof NextResponse) return r;
  const visible = await getVisibleFieldKeys(r.board.id);
  if (req.method === "POST") {
    const internal = internalApiContext(req);
    const release = internal ? null : apiAttachmentUploadSlots.tryAcquire(`user:${r.ctx.user.id}`);
    if (!internal && !release) {
      return NextResponse.json(
        { error: "Gerade werden zu viele Anhänge hochgeladen. Bitte kurz warten und erneut versuchen." },
        { status: 503, headers: { "Retry-After": "30" } },
      );
    }
    try {
      const data = await readAttachmentForm(req);
      if (data instanceof NextResponse) return data;
      if (
        [...data.keys()].some((k) => k !== "file" && k !== "kind" && k !== "uploadPurpose") ||
        data.getAll("file").length !== 1 ||
        data.getAll("kind").length !== 1 ||
        data.getAll("uploadPurpose").length > 1
      )
        return apiError(400, "file und kind sowie optional uploadPurpose=receipt erforderlich.");
      const kind = z
        .enum(["finance_request", "annex_a", "annex_b", "student_card", "other"])
        .safeParse(data.get("kind"));
      const purpose = data.get("uploadPurpose");
      if (purpose != null && (purpose !== "receipt" || data.get("kind") !== "other"))
        return apiError(400, "Quittungen benötigen kind=other und uploadPurpose=receipt.");
      if (r.card.lockedAt && purpose !== "receipt") return apiError(409, new CardFrozenError().message);
      const file = data.get("file");
      if (!kind.success || !(file instanceof File))
        return apiError(400, "Ungültige Datei oder Kategorie.");
      if (!visible.has(purpose === "receipt" ? "receipts" : CARD_ATTACHMENT_FIELD[kind.data]))
        return apiError(400, "Anhangfeld ist deaktiviert.");
      const error = await validateUploadContent(
        file,
        kind.data === "student_card" ? AUSWEIS_MIME : PDF_MIME,
      );
      if (error) return apiError(400, error);
      if (kind.data === "finance_request" && await isPortalCard(r.card.id)) return apiError(409, PORTAL_FINANCE_REQUEST_MESSAGE);
      // Zugangsdaten nach dem (bis zu 25 MiB großen) Body erneut prüfen; Schreibrecht und
      // Felder prüft storeApiAttachment zusätzlich unter der Kartensperre.
      const ctx = await revalidateApiWrite(r.ctx, r.board.id, "Karte nicht gefunden.");
      if (ctx instanceof NextResponse) return ctx;
      try {
        return NextResponse.json(
          {
            attachment: attachmentMetadata(
              await storeApiAttachment(r.card.id, ctx.user.id, kind.data, file, purpose === "receipt" ? "receipt" : undefined, internal ? "mcp" : "api", r.board.id),
            ),
          },
          { status: 201 },
        );
      } catch (error) {
        return apiError(
          409,
          error instanceof PortalFinanceRequestError || error instanceof AttachmentFieldHiddenError ? error.message : "Upload konnte nicht gespeichert werden. Karte erneut laden.",
        );
      }
    } finally {
      release?.();
    }
  }
  const p = pagination(req);
  if (!p.success) return apiError(400, "Ungültige Pagination.");
  const all = (
    await db
      .select()
      .from(attachments)
      .where(trashAnd(activeRows.attachments, eq(attachments.cardId, r.card.id)))
      .orderBy(asc(attachments.id))
  ).filter((a) => isCardAttachmentVisible(a, visible) && !PORTAL_ONLY_KINDS.has(a.kind));
  const { limit, offset } = p.data;
  return NextResponse.json({
    attachments: all.slice(offset, offset + limit).map(attachmentMetadata),
    pagination: { limit, offset, hasMore: all.length > offset + limit },
  });
}
