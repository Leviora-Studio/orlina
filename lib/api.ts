// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { effectiveDoneStatusId } from "@/lib/board-trigger-policy";
import { canManageBoard } from "@/lib/authz";
import { isResourceOwner } from "@/lib/board-ownership";
import { internalApiContext } from "@/lib/api-context";
import { NextResponse } from "next/server";
import { readLimitedBody } from "@/lib/public-api";
import { inventoryBoards, type Board, type BoardStatus, type Card, type User } from "@/lib/db/schema";
import { db } from "@/lib/db";
import { and, eq } from "drizzle-orm";
import { activeRows } from "@/lib/trash-visibility";
import { API_RATE_LIMIT, API_TOKEN_PREFIX, authenticateApiToken, type ApiContext } from "@/lib/api-token";
import { createHash } from "node:crypto";
import { rateLimitDetailed, requestClientKey } from "@/lib/rate-limit";
import { isDbId } from "@/lib/db-id";

export type { ApiContext } from "@/lib/api-token";
export { API_RATE_LIMIT } from "@/lib/api-token";

/** IDs use PostgreSQL integer columns; reject malformed/out-of-range input before querying. */
export function parseApiId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return isDbId(id) ? id : null;
}

/** Einheitliche JSON-Fehlerantwort. */
export function apiError(
  status: number,
  message: string,
  extra?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json({ error: message, ...extra }, { status });
}

/** Obergrenze für JSON-Bodies der Karten-API (Kartenfelder inkl. Haushaltspositionen). */
export const MAX_API_JSON_BYTES = 1_000_000;
/**
 * Gesamtfristen zum Lesen eines Bodys: Ein tröpfelnder Client hält sonst Puffer
 * beliebig lange und schreibt mit einer längst geprüften Berechtigung.
 */
export const API_JSON_READ_TIMEOUT_MS = 30_000;
export const API_UPLOAD_READ_TIMEOUT_MS = 120_000;

/**
 * JSON-Body beim Lesen begrenzen statt `req.json()`: das puffert sonst den
 * gesamten Body, und `Content-Length` fehlt bei chunked/HTTP-2 oft.
 */
export async function readApiJson(
  req: Request,
  maxBytes = MAX_API_JSON_BYTES,
): Promise<{ ok: true; body: unknown } | { ok: false; response: NextResponse }> {
  const raw = await readLimitedBody(req, maxBytes, API_JSON_READ_TIMEOUT_MS);
  if (!raw.ok) {
    return {
      ok: false,
      response: raw.reason === "too_large"
        ? apiError(413, "Request-Body zu groß.")
        : apiError(400, "Body muss gültiges JSON sein."),
    };
  }
  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(raw.body)) };
  } catch {
    return { ok: false, response: apiError(400, "Body muss gültiges JSON sein.") };
  }
}

/**
 * Authentifiziert eine API-Anfrage über den Bearer-Token. Gibt entweder den
 * Auth-Kontext oder eine fertige 401-Antwort zurück (mit `instanceof
 * NextResponse` im Route-Handler prüfen).
 */
export async function authApi(req: Request): Promise<ApiContext | NextResponse> {
  // MCP ruft dieselben Handler mit internem Kontext auf und hat eigene Limits.
  const internal = internalApiContext(req);
  if (internal) return internal;
  // Vorab je Client-IP (begrenzt auch die Token-Abfragen ungültiger Tokens),
  // danach je gültigem Token. Großzügig: Integrationen hinter NAT/CI.
  const byIp = rateLimitDetailed(
    requestClientKey("api-v1-ip", req),
    API_RATE_LIMIT.perIp,
    API_RATE_LIMIT.windowMs,
  );
  if (!byIp.allowed) return tooManyApiRequests(byIp.retryAfterSec);
  const header = req.headers.get("authorization");
  const ctx = await authenticateApiToken(header);
  if (!ctx) {
    return apiError(401, "Ungültiger oder fehlender API-Token.", {
      hint: `Header 'Authorization: Bearer ${API_TOKEN_PREFIX}…' setzen.`,
    });
  }
  // Nur das Token selbst (ohne Schema-Schreibweise), sonst ergäbe „bearer"/„BEARER" je eigene Kontingente.
  const token = (header ?? "").trim().replace(/^bearer\s+/i, "");
  const tokenKey = createHash("sha256").update(token).digest("hex").slice(0, 32);
  const byToken = rateLimitDetailed(
    `api-v1-token:${tokenKey}`,
    API_RATE_LIMIT.perToken,
    API_RATE_LIMIT.windowMs,
  );
  if (!byToken.allowed) return tooManyApiRequests(byToken.retryAfterSec);
  return ctx;
}

function tooManyApiRequests(retryAfterSec: number): NextResponse {
  const res = apiError(429, "Zu viele Anfragen. Bitte später erneut versuchen.");
  res.headers.set("Retry-After", String(retryAfterSec));
  return res;
}

/**
 * Darf der Token dieses Board überhaupt sehen? (Board-Scope, ZUSÄTZLICH zur
 * Live-Zugriffsprüfung des Nutzers via canAccessBoard.)
 */
export function tokenAllowsBoard(ctx: ApiContext, boardId: number): boolean {
  return ctx.boardIds == null || ctx.boardIds.has(boardId);
}

/** 403 zurückgeben, wenn der Token nur Lese-Rechte hat. */
export function requireWriteScope(ctx: ApiContext): NextResponse | null {
  if (ctx.scope !== "write") {
    return apiError(403, "Dieser Token hat nur Lese-Rechte (scope=read).");
  }
  return null;
}

/**
 * Schreibende Handler nach dem Lesen des Bodys: Token bzw. MCP-Freigabe, Person,
 * Scope und Board-Beschränkung erneut prüfen (Widerruf, Deaktivierung oder
 * geänderte Freigabe während eines langsamen Uploads). Liefert den frischen
 * Kontext oder eine fertige Fehlerantwort (401/403/404).
 */
export async function revalidateApiWrite(
  ctx: ApiContext,
  boardId: number,
  notFoundMessage: string,
): Promise<ApiContext | NextResponse> {
  const fresh = ctx.revalidate ? await ctx.revalidate() : ctx;
  if (!fresh || fresh.user.id !== ctx.user.id || !fresh.user.isActive)
    return apiError(401, "Ungültiger oder fehlender API-Token.");
  const denied = requireWriteScope(fresh);
  if (denied) return denied;
  if (!tokenAllowsBoard(fresh, boardId)) return apiError(404, notFoundMessage);
  return fresh;
}

/** Rolle des Nutzers bezogen auf ein Board. */
export async function boardRole(user: User, board: Board): Promise<"admin" | "owner" | "member"> {
  // Leih-Systemboard: Eigentümer sind ausschließlich die aktuellen Inventareigentümer;
  // alte Board-Eigentümerzeilen gewähren dort keine Rolle (wie canManageBoard).
  if (board.inventoryBoardId != null) {
    const [inventory] = await db.select({ id: inventoryBoards.id, ownerId: inventoryBoards.ownerId }).from(inventoryBoards)
      .where(and(activeRows.inventoryBoards, eq(inventoryBoards.id, board.inventoryBoardId)));
    if (inventory && await isResourceOwner("inventory", inventory, user.id)) return "owner";
    return user.role === "admin" ? "admin" : "member";
  }
  if (await isResourceOwner("board",board,user.id)) return "owner";
  if (user.role === "admin") return "admin";
  if(await canManageBoard(user,board))return "owner";
  return "member";
}

export async function serializeBoard(board: Board, user: User) {
  const role = await boardRole(user, board);
  // Verwaltungsmetadaten nach derselben Regel wie die Spalten (serializeStatus):
  // keine bei gesperrten Boards, Leih-Systemboards nur für Inventareigentümer/Admins.
  const canManage = await canManageBoard(user, board);
  return {
    id: board.id,
    name: board.name,
    description: board.description,
    // Die rohe Eigentümer-ID sieht im Web nur ein Verwalter (in den Einstellungen);
    // ein normales Mitglied erfährt über `role` nur, ob es selbst Eigentümer ist.
    ...(canManage ? {
      ownerId: board.ownerId,
      receiptToStatusId: board.receiptToStatusId,
      resubmitStatusId: board.resubmitStatusId,
    } : {}),
    role,
    doneStatusId: effectiveDoneStatusId(board),
    isApplicationBoard: board.isApplicationBoard,
    completedStatusId: board.completedStatusId,
    createdAt: board.createdAt,
  };
}

export function serializeStatus(s: BoardStatus, canManage = false, archiveAllowed = true) {
  return {
    id: s.id,
    name: s.name,
    position: s.position,
    isArchiveTrigger: archiveAllowed && s.isArchiveTrigger,
    isLockColumn: s.isLockColumn,
    // Keep retired date flags false for existing clients. Administrative
    // metadata visibility remains unchanged.
    ...(canManage ? {
      isInstructionTrigger: false,
      isTransferTrigger: false,
      isReceiptTrigger: s.isReceiptTrigger,
    } : {}),
  };
}

/**
 * Karte → öffentliches API-JSON. Beträge als Integer-Cent.
 *
 * `visible` = die am Board AKTIVIERTEN optionalen Feld-Schlüssel. Deaktivierte
 * Felder werden NICHT ausgeliefert, damit die API nicht mehr zeigt als die
 * Web-UI (die deaktivierte Felder ausblendet). Ohne `visible` (Fallback) wird
 * alles ausgegeben. Titel/Status/Position/Zeitstempel sind immer sichtbar.
 */
export function serializeCard(
  c: Card,
  extra?: { statusName?: string; boardName?: string; assigneeUserIds?: number[] },
  visible?: Set<string>,
) {
  const show = (key: string) => visible == null || visible.has(key);
  const out: Record<string, unknown> = {
    id: c.id,
    budgetMode: c.budgetMode,
    budgetRevision: c.budgetRevision,
    boardId: c.boardId,
    statusId: c.statusId,
    lockedAt: c.lockedAt,
    lockedBy: c.lockedBy,
    publicStatusId: c.publicStatusId,
    ...(extra?.statusName !== undefined ? { statusName: extra.statusName } : {}),
    ...(extra?.boardName !== undefined ? { boardName: extra.boardName } : {}),
    position: c.position,
    title: c.title,
    locationId: c.locationId,
    // nextcloudLink wird bewusst NICHT ausgegeben — er ist im Web auf keiner
    // Oberfläche sichtbar (nur intern beim Archivieren gesetzt).
    archivedAt: c.archivedAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
  // Optionale Felder nur, wenn am Board aktiviert (gleiche Keys wie Schreib-API).
  if (show("applicant")) out.applicant = c.applicant;
  if (show("number")) out.number = c.number;
  if (show("budget_title")) out.budgetTitle = c.budgetTitle;
  if (show("priority")) out.priorityId = c.priorityId;
  if (show("account")) out.accountId = c.accountId;
  if (show("assignee")) out.assigneeUserIds = extra?.assigneeUserIds ?? [];
  if (show("creator")) out.creatorUserId = c.creatorUserId;
  if (show("deadline")) out.deadline = c.deadline;
  if (show("meeting")) out.meeting = c.meeting;
  if (show("decision_ref")) out.decisionRef = c.decisionRef;
  if (show("instruction_date")) out.instructionDate = c.instructionDate;
  if (show("transfer_date")) out.transferDate = c.transferDate;
  if (show("requested_amount")) out.requestedAmountCents = c.requestedAmount;
  if (show("approved_amount")) out.approvedAmountCents = c.approvedAmount;
  if (show("actual_amount")) out.actualAmountCents = c.actualAmount;
  if (show("notes")) out.notes = c.notes;
  if (show("applicant_note")) out.applicantNote = c.applicantNote;
  return out;
}
