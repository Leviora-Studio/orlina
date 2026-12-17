// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Entwürfe des Antragsassistenten (docs/ANTRAGSPORTAL_PLAN.md, Phase 4). Ein Entwurf
// ist nur über seinen Entwurfslink erreichbar; gespeichert wird ausschließlich der
// Hash des Tokens. Jede Änderung verlängert die Aufbewahrung auf 30 Tage.
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationDrafts, attachments, cards, type ApplicationDraft, type ApplicationDraftMode } from "@/lib/db/schema";
import { AUSWEIS_MIME, MAX_UPLOAD_BYTES } from "@/lib/constants";
import { absPath, canonicalUploadName, displayFileName, resolveMime, slotFileName, uploadContentError, validateUpload } from "@/lib/attachments";
import { clientIpHmac } from "@/lib/client-ip";
import { deriveKey } from "@/lib/crypto";
import { generateToken } from "@/lib/token";
import { rateLimit } from "@/lib/rate-limit";
import { activeRows } from "@/lib/trash-visibility";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { DRAFT_RETENTION_DAYS, MAX_DRAFTS_PER_DAY, emptyDraft, normalizeDraft, type DraftData } from "@/lib/application-portal/model";
import { listPortalLocations, type PortalLocation } from "@/lib/application-portal/settings";

export class DraftError extends Error {}

const CLIENT_KEY = deriveKey("application-draft-client");
export const hashDraftToken = (token: string) => createHash("sha256").update(`draft:${token}`).digest("hex");
/** Pseudonyme Client-Kennung (HMAC der IP). Außerhalb eines Requests (Hintergrundjobs, Tests) „local“. */
export async function draftClientHash(): Promise<string> {
  try { return await clientIpHmac(CLIENT_KEY); } catch { return "local"; }
}
const expiry = (from = new Date()) => new Date(from.getTime() + DRAFT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,64}$/;

/** Token aus einem eingefügten Entwurfslink oder dem reinen Token. */
export function draftTokenFromInput(input: string): string | null {
  const value = input.trim();
  const match = value.match(/\/antrag\/entwurf\/([A-Za-z0-9_-]+)/);
  const token = match ? match[1] : value;
  return TOKEN_PATTERN.test(token) ? token : null;
}

/**
 * Speichername eines Entwurfsuploads: UUID plus gekürzter, bereinigter Anzeigename
 * (Dateisysteme erlauben höchstens 255 Bytes je Namensbestandteil).
 */
function draftDiskName(name: string): string {
  let base = displayFileName(name).replace(/[\\/]/g, "_");
  while (Buffer.byteLength(base) > 120) base = base.slice(0, -1);
  return `${randomUUID()}-${base}`;
}

async function saveDraftFile(bytes: Buffer, name: string): Promise<string> {
  const rel = join("drafts", randomUUID(), draftDiskName(name));
  const abs = absPath(rel);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, bytes, { flag: "wx" });
  return rel;
}

async function removeDraftFile(rel: string | null) {
  if (!rel || !rel.startsWith("drafts/")) return;
  await rm(dirname(absPath(rel)), { recursive: true, force: true }).catch(() => undefined);
}

type PreparedCard = { path: string; name: string; mime: string; size: number; sha256: string };
async function prepareStudentCard(file: File): Promise<PreparedCard> {
  const error = validateUpload(file, AUSWEIS_MIME);
  if (error) throw new DraftError(error);
  if (file.size > MAX_UPLOAD_BYTES) throw new DraftError("Die Datei ist zu groß.");
  const bytes = Buffer.from(await file.arrayBuffer());
  const mime = resolveMime(file);
  const contentError = uploadContentError(bytes, mime);
  if (contentError) throw new DraftError(contentError);
  const path = await saveDraftFile(bytes, file.name);
  return { path, name: canonicalUploadName(displayFileName(file.name), mime), mime, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

const DRAFT_QUOTA_MESSAGE = "Von deinem Netzwerk wurden heute bereits sehr viele Entwürfe angelegt. Bitte versuche es morgen erneut oder setze einen vorhandenen Entwurf fort.";

/**
 * Tageskontingent je Client, VOR jeder Dateiarbeit: Der Prozesszähler zählt Anlageversuche
 * unabhängig davon, ob Entwürfe später eingereicht (und damit gelöscht) werden.
 */
function takeDraftQuota(clientHash: string) {
  if (!rateLimit(`application-draft-create:${clientHash}`, MAX_DRAFTS_PER_DAY, 24 * 60 * 60 * 1000)) throw new DraftError(DRAFT_QUOTA_MESSAGE);
}

async function insertDraft(input: { mode: ApplicationDraftMode; sourceCardId: number | null; locationId: number | null; data: DraftData; card: PreparedCard | null }, clientHash: string): Promise<string> {
  const token = generateToken();
  try {
    // Zählen und Anlegen unter einer Sperre je Client: parallele Anfragen überschreiten den Deckel nicht.
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${0x445246}, hashtext(${clientHash}))`);
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const [count] = await tx.select({ value: sql<number>`count(*)::int` }).from(applicationDrafts).where(and(eq(applicationDrafts.clientHash, clientHash), gte(applicationDrafts.createdAt, since)));
      if ((count?.value ?? 0) >= MAX_DRAFTS_PER_DAY) return false;
      await tx.insert(applicationDrafts).values({
        tokenHash: hashDraftToken(token), mode: input.mode, sourceCardId: input.sourceCardId, locationId: input.locationId, data: input.data,
        studentCardPath: input.card?.path ?? null, studentCardName: input.card?.name ?? null, studentCardMime: input.card?.mime ?? null,
        studentCardSize: input.card?.size ?? null, studentCardSha256: input.card?.sha256 ?? null, clientHash, expiresAt: expiry(),
      });
      return true;
    });
    if (!created) throw new DraftError(DRAFT_QUOTA_MESSAGE);
  } catch (error) { await removeDraftFile(input.card?.path ?? null); throw error; }
  return token;
}

/**
 * Neuer Entwurf: entsteht erst mit dem hochgeladenen Studierendenausweis und nur, solange
 * das Antragsportal aktiv ist und mindestens einen wählbaren Standort hat.
 */
export async function createDraft(file: File): Promise<string> {
  if (!(await listPortalLocations()).length) throw new DraftError("Anträge können derzeit nicht gestellt werden.");
  const clientHash = await draftClientHash();
  takeDraftQuota(clientHash);
  const card = await prepareStudentCard(file);
  return insertDraft({ mode: "new", sourceCardId: null, locationId: null, data: emptyDraft(), card }, clientHash);
}

export async function loadDraft(token: string): Promise<ApplicationDraft | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const [draft] = await db.select().from(applicationDrafts).where(eq(applicationDrafts.tokenHash, hashDraftToken(token)));
  if (!draft || draft.expiresAt.getTime() <= Date.now()) return null;
  return draft;
}

export async function requireDraft(token: string): Promise<ApplicationDraft> {
  const draft = await loadDraft(token);
  if (!draft) throw new DraftError("Dieser Entwurf existiert nicht mehr. Entwürfe werden 30 Tage nach der letzten Änderung gelöscht.");
  return draft;
}

/**
 * Für diesen Entwurf wählbare Standorte. Eine neue Fassung bleibt beim Gremium (Board) des
 * Antrags: Nur dessen Standorte sind wählbar, sonst trüge das gesiegelte PDF Standort und
 * Briefkopf eines fremden Gremiums.
 */
export async function draftLocations(draft: Pick<ApplicationDraft, "mode" | "sourceCardId">): Promise<PortalLocation[]> {
  const rows = await listPortalLocations();
  if (draft.mode !== "amendment" || draft.sourceCardId == null) return rows;
  const [source] = await db.select({ boardId: cards.boardId }).from(cards).where(and(activeRows.cards, eq(cards.id, draft.sourceCardId)));
  return source ? rows.filter((row) => row.boardId === source.boardId) : [];
}

/** Gespeicherter Standort des Entwurfs, sofern er für ihn derzeit wählbar ist. */
export async function validDraftLocation(draft: Pick<ApplicationDraft, "mode" | "sourceCardId" | "locationId">): Promise<PortalLocation | null> {
  if (draft.locationId == null) return null;
  return (await draftLocations(draft)).find((row) => row.id === draft.locationId) ?? null;
}

/** Speichert Entwurfsdaten; die Revision verhindert, dass sich zwei Tabs überschreiben. */
export async function saveDraft(token: string, revision: number, raw: unknown, requestedLocationId: number | null): Promise<{ revision: number; data: DraftData }> {
  const draft = await requireDraft(token);
  const data = normalizeDraft(raw);
  if (!data.holderTouched) data.payee.holder = data.applicant.name;
  // Nur derzeit wählbare Standorte speichern; alles andere gilt als „kein Standort“.
  const locationId = requestedLocationId == null ? null : (await validDraftLocation({ ...draft, locationId: requestedLocationId }))?.id ?? null;
  const [row] = await db.update(applicationDrafts).set({ data, locationId, revision: sql`${applicationDrafts.revision} + 1`, updatedAt: new Date(), expiresAt: expiry() })
    .where(and(eq(applicationDrafts.id, draft.id), eq(applicationDrafts.revision, revision))).returning({ revision: applicationDrafts.revision });
  if (!row) throw new DraftError("Der Entwurf wurde inzwischen in einem anderen Fenster geändert. Bitte lade die Seite neu.");
  return { revision: row.revision, data };
}

/**
 * Ausweis ersetzen. Die neue Datei wird vor der Transaktion geschrieben; unter der
 * Zeilensperre wird der aktuelle Pfad gelesen und getauscht, damit parallele Uploads
 * nicht alle denselben alten Pfad löschen und ihre eigenen Dateien verwaist liegen lassen.
 * Nach dem Commit wird genau die ersetzte Datei entfernt (bzw. die neue, falls der
 * Entwurf inzwischen fehlt).
 */
export async function replaceDraftStudentCard(token: string, file: File): Promise<void> {
  const draft = await requireDraft(token);
  const card = await prepareStudentCard(file);
  let swapped: { replaced: string | null } | null;
  try {
    swapped = await db.transaction(async (tx) => {
      const [current] = await tx.select({ path: applicationDrafts.studentCardPath }).from(applicationDrafts).where(eq(applicationDrafts.id, draft.id)).for("update");
      if (!current) return null;
      await tx.update(applicationDrafts).set({ studentCardPath: card.path, studentCardName: card.name, studentCardMime: card.mime, studentCardSize: card.size, studentCardSha256: card.sha256, revision: sql`${applicationDrafts.revision} + 1`, updatedAt: new Date(), expiresAt: expiry() })
        .where(eq(applicationDrafts.id, draft.id));
      return { replaced: current.path };
    });
  } catch (error) {
    await removeDraftFile(card.path);
    throw error;
  }
  if (!swapped) { await removeDraftFile(card.path); throw new DraftError("Der Entwurf existiert nicht mehr."); }
  if (swapped.replaced !== card.path) await removeDraftFile(swapped.replaced);
}

export async function draftStudentCardBytes(draft: ApplicationDraft): Promise<Buffer | null> {
  if (!draft.studentCardPath) return null;
  try { return await readFile(absPath(draft.studentCardPath)); } catch { return null; }
}

/** Entwurf nach erfolgreicher Einreichung entfernen (Datei nach dem Commit). */
export async function deleteDraft(draft: Pick<ApplicationDraft, "id" | "studentCardPath">, options: { keepFile?: boolean } = {}) {
  await db.delete(applicationDrafts).where(eq(applicationDrafts.id, draft.id));
  if (!options.keepFile) await removeDraftFile(draft.studentCardPath);
}

/** Täglicher Wartungslauf: abgelaufene Entwürfe samt Ausweisdatei endgültig löschen. */
export async function purgeExpiredDrafts(now = new Date()): Promise<number> {
  const rows = await db.delete(applicationDrafts).where(lte(applicationDrafts.expiresAt, now)).returning({ path: applicationDrafts.studentCardPath });
  for (const row of rows) await removeDraftFile(row.path);
  return rows.length;
}

/**
 * Vorausgefüllter Entwurf aus der aktuellen Fassung eines Antrags: als neue Fassung
 * (Änderung) oder als komplett neuer Antrag (Zurückziehen und neu stellen).
 * Nur eine Änderung (bleibt auf demselben Board) übernimmt bei sichtbarem Ausweisfeld
 * eine eigene Kopie des Studierendenausweises; ein Ersatzantrag kann ein anderes
 * Zielboard wählen und verlangt deshalb immer einen neuen Upload (wie E-Mail/IBAN).
 */
export async function createDraftFromCard(cardId: number, mode: "amendment" | "replacement", data: DraftData, locationId: number | null): Promise<string> {
  const [card] = await db.select({ id: cards.id, boardId: cards.boardId }).from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  if (!card) throw new DraftError("Antrag nicht gefunden.");
  // Kein Entwurf (und keine Ausweiskopie auf Platte), wenn das Antragsportal deaktiviert ist
  // oder bei einer Änderung kein Standort auf das Board des Antrags leitet.
  const portalLocations = await listPortalLocations();
  const allowedLocations = mode === "amendment" ? portalLocations.filter((loc) => loc.boardId === card.boardId) : portalLocations;
  if (!allowedLocations.length) {
    throw new DraftError(mode === "amendment" ? "Änderungen über das Antragsportal sind derzeit nicht möglich." : "Anträge können derzeit nicht gestellt werden.");
  }
  const safeLocationId = locationId != null && allowedLocations.some((loc) => loc.id === locationId) ? locationId : null;
  const clientHash = await draftClientHash();
  takeDraftQuota(clientHash);
  let prepared: PreparedCard | null = null;
  if (mode === "amendment" && (await getVisibleFieldKeys(card.boardId)).has("student_card")) {
    const [studentCard] = await db.select().from(attachments).where(and(activeRows.attachments, eq(attachments.cardId, cardId), eq(attachments.kind, "student_card")));
    if (studentCard) {
      // Neutraler Anzeigename statt des gespeicherten Dateinamens: Dieser kann eine (inzwischen)
      // ausgeblendete Antragsnummer enthalten und erscheint im Entwurf, in der Vorschau und im Antrags-PDF.
      const name = slotFileName("student_card", studentCard.filename, null, studentCard.mime);
      const rel = join("drafts", randomUUID(), draftDiskName(name));
      await mkdir(dirname(absPath(rel)), { recursive: true });
      await copyFile(absPath(studentCard.path), absPath(rel));
      const bytes = await readFile(absPath(rel));
      prepared = { path: rel, name, mime: studentCard.mime, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
    }
  }
  return insertDraft({ mode, sourceCardId: cardId, locationId: safeLocationId, data: { ...data, invoiceChosen: true, receiptConfirmed: true }, card: prepared }, clientHash);
}

