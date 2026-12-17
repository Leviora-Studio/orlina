// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { attachments, boards, boardStatuses, cards } from "@/lib/db/schema";
import {
  ATTACHMENT_KIND_LABELS,
  PUBLIC_ATTACHMENT_KINDS,
} from "@/lib/constants";
import { dbErrorWithoutParams } from "@/lib/db-errors";
import { isValidStatusToken } from "@/lib/public-status-url";
import { isFeedbackToken } from "@/lib/public-feedback-submission";
import { isArchiveTriggerEnabled } from "@/lib/board-trigger-policy";
import { publicGates } from "@/lib/public-workflow";
import { isPublicFinalStatus } from "@/lib/application-board-roles";
import { getVisibleFieldKeys } from "@/lib/board-fields";
import { isCardAttachmentVisible } from "@/lib/card-attachment-visibility";

/**
 * Gemeinsame LESENDE Sicht auf den öffentlichen Antragsstatus — genutzt von
 *   1. der Webansicht `/status/{token}`
 *   2. dem öffentlichen API-Endpunkt `POST /api/public/v1/status`
 *
 * Der Zweck ist, dass Webansicht und API nicht auseinanderlaufen können: Was
 * hier nicht drinsteht, sieht auch niemand. Insbesondere die Sichtbarkeit der
 * Anhänge und die Berechnung der verfügbaren Aktionen liegen genau EINMAL vor.
 *
 * Für Feedback gibt es die entsprechende Funktion `getFeedbackByToken()` in
 * `lib/public-feedback-submission.ts` (Snapshot-basiert).
 */

/**
 * Öffentlich sichtbare benannte Slots in fester Anzeige-Reihenfolge. Die
 * Beschriftung kommt aus `ATTACHMENT_KIND_LABELS` — dieselbe Quelle wie die
 * Board-Einstellungen, damit beide nicht auseinanderlaufen.
 *
 * Der Studierendenausweis fehlt hier bewusst: Er ist rein intern und darf
 * öffentlich weder auftauchen noch abrufbar sein.
 */
const NAMED_PUBLIC_KINDS = (
  ["finance_request", "annex_a", "annex_b"] as const
).map((kind) => ({ kind, label: ATTACHMENT_KIND_LABELS[kind] }));

/**
 * Liegt die Karte zu diesem Token auf einem Leih-System-Board?
 *
 * Jede Karte braucht laut Schema einen Token (`cards.token` ist NOT NULL
 * UNIQUE), also bekommt auch die Tracking-Karte eines Leihvorgangs einen —
 * obwohl sie keinen braucht: Der öffentliche Ausleih-Status hängt an einem
 * EIGENEN Token an der Vorgangszeile (`inventory_loans.token`,
 * `/inventar/status/{token}`) und ist von dieser Sperre nicht betroffen.
 *
 * Ohne die Sperre lieferte `/status/{Karten-Token}` für eine Leihkarte eine
 * vollwertige ANTRAGS-Statusseite samt Gegenstandsname, Entleihername und
 * offenem PDF-Upload — ein Ausgabeweg, den es laut Codekommentar in
 * `maybeCreateTrackingCard` („wird nicht veröffentlicht") gar nicht geben soll.
 */
async function isLoanTrackingToken(token: string): Promise<boolean> {
  if (!isValidStatusToken(token)) return false;
  try {
    const [row] = await db
      .select({ inventoryBoardId: boards.inventoryBoardId })
      .from(cards)
      .innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId)))
      .where(trashAnd(activeRows.cards, eq(cards.token, token)))
      .limit(1);
    return row?.inventoryBoardId != null;
  } catch (e) {
    // Token ist Query-Parameter → nie im Fehlertext weiterreichen (Logs).
    throw dbErrorWithoutParams(e, "loan-tracking-token-check");
  }
}

/**
 * Ist dieser Token ein ANTRAGS-Token? Feedback- und Leih-Tracking-Karten sind
 * ganz normale Karten auf einem echten Board — ohne diese Prüfung könnte ein
 * Gremiumsmitglied dort intern eine PDF anhängen, und der Einreicher lüde sie
 * über seinen Feedback-Token herunter, obwohl die Feedback-Statusseite bewusst
 * gar keine Dokumentenliste zeigt.
 *
 * Für die schreibenden bzw. dateiliefernden Antrags-Einstiege, die die Karte
 * selbst nachschlagen: Anhang-Route, PDF-Route und die beiden Server Actions.
 * Die Statusseite hat ihre eigene Sperre (`getApplicationStatusByToken`) — nur
 * ein Einstieg ohne Sperre reicht, um die Trennung auszuhebeln. Gibt `null`
 * zurück, wenn der Token unbekannt ist ODER zu einem Feedback bzw. einem
 * Leihvorgang gehört; die Aufrufer machen daraus dieselbe generische „nicht
 * gefunden"-Antwort.
 */
export async function resolveApplicationCardId(
  token: string,
): Promise<number | null> {
  if (!isValidStatusToken(token)) return null;
  let row: { id: number; inventoryBoardId: number | null } | undefined;
  try {
    // `cards.board_id` ist NOT NULL mit FK auf boards — der INNER JOIN verliert
    // also keine Zeile und liefert die System-Board-Kennung gleich mit.
    [row] = await db
      .select({ id: cards.id, inventoryBoardId: boards.inventoryBoardId })
      .from(cards)
      .innerJoin(boards, trashAnd(activeRows.boards, eq(boards.id, cards.boardId)))
      .where(trashAnd(activeRows.cards, eq(cards.token, token)))
      .limit(1);
  } catch (e) {
    // Drizzle-Fehlertexte enthalten die Query-Parameter — hier den geheimen
    // Status-Token, der nie in Logs landen darf. Param-frei weiterwerfen.
    throw dbErrorWithoutParams(e, "status-loader");
  }
  if (!row) return null;
  // Leih-Tracking-Karte: eigener Status-Weg (/inventar/status/{token}).
  if (row.inventoryBoardId != null) return null;
  if (await isFeedbackToken(token)) return null;
  return row.id;
}

/**
 * Darf für diesen Token ein Live-Stream (SSE) laufen?
 *
 * Der Stream unter `/api/status/{token}/stream` bedient BEIDE öffentlichen
 * Kartenseiten (Antrag und Feedback) — Feedback-Tokens dürfen hier deshalb
 * nicht mitgesperrt werden, Leih-Tracking-Karten schon: Für sie gibt es keine
 * öffentliche Kartenseite mehr, ein Änderungs-Ticker wäre nur ein Restsignal.
 */
export async function isPublicCardStreamToken(token: string): Promise<boolean> {
  return !(await isLoanTrackingToken(token));
}

export type PublicDocument = {
  id: number;
  kind: string;
  /** Anzeigename des Slots; bei nachgereichten Dateien der Dateiname. */
  label: string;
  filename: string;
  mime: string;
};

/**
 * Welchen „Einreichen"-Knopf zeigt die Webansicht gerade?
 *   resubmission = Nachreichung, receipt = Quittung, null = keinen.
 */
export type SubmitMode = "resubmission" | "receipt" | null;

export type PublicApplicationStatus = {
  approvedAmountCents: number | null;
  canResubmit: boolean;
  canReceipt: boolean;
  token: string;
  number: string | null;
  title: string;
  applicant: string | null;
  statusName: string | null;
  createdAt: Date;
  updatedAt: Date;
  resubmittedAt: Date | null;
  applicantNote: string | null;
  /** Antrag liegt in der Archiv-Trigger-Spalte → öffentlich abgeschlossen. */
  archived: boolean;
  /** Dürfen öffentlich weitere Dateien hinzugefügt werden? */
  canUploadDocuments: boolean;
  /** Nur Webansicht (nicht Teil der öffentlichen API): Bereich „Dateien (PDF)“ sichtbar, d. h. allgemeine Dateien und Nachreichungen sind überhaupt möglich. */
  acceptsGeneralFiles: boolean;
  submitMode: SubmitMode;
  documents: PublicDocument[];
};

/**
 * Kartenfeld der öffentlich nachgereichten allgemeinen Dateien und Nachreichungen (`kind=other`).
 * Ist es am Board ausgeblendet, sähe das Gremium solche Dateien nicht; öffentlich sind sie dann
 * nicht einreichbar. Quittungen folgen ihrem eigenen Bereich `receipts`.
 */
export const PUBLIC_UPLOAD_FIELD = "other_pdfs";

/**
 * Datei über den Status-Token abrufbar: Whitelist-Arten (ohne Studierendenausweis),
 * aber nie die intern aus der Board-Vorlage erzeugten Anweisungen. Diese sind ein
 * eigener interner Ablauf (Konten, Haushaltstitel, Unterschriften), auch wenn sie als
 * `other` gespeichert sind. Gemeinsam für Statusansicht, Status-API und Download.
 */
export function isPublicStatusAttachment(att: { kind: string; uploadPurpose: string | null }): boolean {
  return (PUBLIC_ATTACHMENT_KINDS as readonly string[]).includes(att.kind) && att.uploadPurpose !== "instruction";
}

/**
 * Lädt den öffentlichen Antragsstatus zu einem Token.
 *
 * Gibt `undefined` zurück, wenn es den Token nicht gibt ODER er zu einem
 * FEEDBACK gehört — Feedback hat eine eigene Statusseite und darf hier nicht
 * als Antrag erscheinen. Beide Fälle sind bewusst nicht unterscheidbar.
 */
export async function getApplicationStatusByToken(
  token: string,
): Promise<PublicApplicationStatus | undefined> {
  if (!isValidStatusToken(token)) return undefined;

  let row;
  try {
    [row] = await db
      .select({
        id: cards.id,
        boardId: cards.boardId,
        statusId: sql<number | null>`${cards.publicStatusId}`,
        lockedAt: cards.lockedAt,
        archivedAt: cards.archivedAt,
        withdrawnAt: cards.withdrawnAt,
        applicationDecision: cards.applicationDecision,
        number: cards.number,
        approvedAmountCents: cards.approvedAmount,
        title: cards.title,
        applicant: cards.applicant,
        createdAt: cards.createdAt,
        updatedAt: cards.updatedAt,
        resubmittedAt: cards.resubmittedAt,
        applicantNote: cards.applicantNote,
        statusName: sql<string>`coalesce(${boardStatuses.name}, 'Bestätigung ausstehend')`,
        isArchiveTrigger: boardStatuses.isArchiveTrigger,
        isReceiptTrigger: boardStatuses.isReceiptTrigger,
      })
      .from(cards)
      .leftJoin(boardStatuses, trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, sql`${cards.publicStatusId}`), eq(boardStatuses.boardId, cards.boardId))))
      .where(trashAnd(activeRows.cards, eq(cards.token, token)))
      .limit(1);
  } catch (e) {
    // Token ist Query-Parameter → nie im Fehlertext weiterreichen (Logs).
    throw dbErrorWithoutParams(e, "status-loader");
  }
  if (!row) return undefined;
  if (await isFeedbackToken(token)) return undefined;

  // Board-Gates: bestimmen, ob/welcher „Einreichen"-Knopf erscheint.
  const [board] = await db
    .select({
      id: boards.id,
      resubmitStatusId: boards.resubmitStatusId,
      receiptToStatusId: boards.receiptToStatusId,
      inventoryBoardId: boards.inventoryBoardId,
      attachmentFields: boards.attachmentFields,
      isApplicationBoard: boards.isApplicationBoard,
      closedAt: boards.closedAt,
      completedStatusId: boards.completedStatusId,
      expiredStatusId: boards.expiredStatusId,
      rejectedStatusId: boards.rejectedStatusId,
      withdrawnStatusId: boards.withdrawnStatusId,
    })
    .from(boards)
    .where(trashAnd(activeRows.boards, eq(boards.id, row.boardId)))
    .limit(1);
  // Leih-Tracking-Karte: kein Antrag, sondern ein Leihvorgang mit eigenem
  // öffentlichen Weg (/inventar/status/{token}). Wie ein unbekannter Token
  // behandeln — von außen nicht unterscheidbar.
  // Ein inzwischen gelöschtes Board (Papierkorb) behandelt den Token wie unbekannt.
  if (!board || board.inventoryBoardId != null) return undefined;
  // Ausgeblendete Kartenfelder bleiben auch öffentlich verborgen (Nummer, Hinweis, genehmigter Betrag, Dateibereiche).
  const visible = await getVisibleFieldKeys(row.boardId);
  // Genehmigter Betrag nur bei sichtbarem Kartenfeld; auf Antragsboards mit Sperrspalten
  // erst nach der Kartensperre (vorher wäre es eine unbestätigte Entscheidung). Abgelehnte
  // Anträge (Bescheid oder bestätigte Spalte „Abgelehnt“) zeigen nie einen intern vorläufig
  // eingetragenen Betrag.
  const rejected = row.applicationDecision === "rejected" || (board.rejectedStatusId != null && row.statusId === board.rejectedStatusId);
  let approvedAmountCents: number | null = null;
  if (row.approvedAmountCents != null && visible.has("approved_amount") && !rejected) {
    const hasLockColumns = board.isApplicationBoard && (await db.select({ id: boardStatuses.id }).from(boardStatuses)
      .where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.boardId, row.boardId), eq(boardStatuses.isLockColumn, true)))).limit(1)).length > 0;
    if (!hasLockColumns || row.lockedAt != null) approvedAmountCents = row.approvedAmountCents;
  }

  // Liegt der Antrag in der Archiv-Spalte (Nextcloud-Trigger), ist er
  // abgeschlossen: kein öffentliches Nachreichen / Einreichen mehr.
  // Gesperrte Antragsboards eines abgeschlossenen Haushaltsjahres ebenso.
  const archived = !!board && (isArchiveTriggerEnabled(board, row) || board.closedAt != null || row.archivedAt != null);
  const target = board?.receiptToStatusId == null ? [] : await db.select({ id: boardStatuses.id }).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, board.receiptToStatusId), eq(boardStatuses.boardId, row.boardId))));
  const publicAccess = publicGates(archived, !!row.isReceiptTrigger, row.statusId, board ?? { resubmitStatusId: null, receiptToStatusId: null }, target.length > 0);

  const canResubmit = !row.lockedAt && !row.withdrawnAt && publicAccess.canResubmit;
  const canReceipt = !archived && !row.withdrawnAt && (board?.attachmentFields==null||board.attachmentFields.includes("receipts")) && (!!row.lockedAt || publicAccess.canReceipt);
  const atts = await db
    .select()
    .from(attachments)
    .where(
      trashAnd(activeRows.attachments, and(
        eq(attachments.cardId, row.id),
        // Whitelist aus den Konstanten — der Studierendenausweis steht dort
        // bewusst NICHT drin und kann so nie öffentlich werden.
        inArray(attachments.kind, [...PUBLIC_ATTACHMENT_KINDS]),
      )),
    )
    .orderBy(asc(attachments.uploadedAt))
    // Ausgeblendete Dateibereiche des Boards sind auch über den Status-Link nicht abrufbar.
    .then((rows) => rows.filter((att) => isPublicStatusAttachment(att) && isCardAttachmentVisible(att, visible)));

  const documents: PublicDocument[] = [];
  for (const n of NAMED_PUBLIC_KINDS) {
    const file = atts.find((a) => a.kind === n.kind);
    if (file) {
      documents.push({
        id: file.id,
        kind: file.kind,
        label: n.label,
        filename: file.filename,
        mime: file.mime,
      });
    }
  }
  // Nachgereichte Dateien haben keinen festen Slot-Namen — dort ist der
  // Dateiname zugleich das Label (wie in der Webansicht).
  for (const a of atts.filter((x) => x.kind === "other")) {
    documents.push({
      id: a.id,
      kind: a.kind,
      label: a.filename,
      filename: a.filename,
      mime: a.mime,
    });
  }

  return {
    token,
    approvedAmountCents,
    canResubmit,
    canReceipt,
    number: visible.has("number") ? row.number : null,
    title: row.title,
    applicant: visible.has("applicant") ? row.applicant : null,
    statusName: row.statusName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    resubmittedAt: row.resubmittedAt,
    applicantNote: visible.has("applicant_note") ? row.applicantNote : null,
    archived,
    // Exakt die Bedingung der Webansicht (lib/public-workflow.ts): Archiv, Sperre, Rückzug und
    // Abschlussspalten beenden allgemeine Nachträge; ohne sichtbaren Bereich „Dateien (PDF)“ gibt es keine.
    canUploadDocuments: !archived && !row.lockedAt && !row.withdrawnAt && visible.has(PUBLIC_UPLOAD_FIELD) && !(await isPublicFinalStatus(board, row.statusId)),
    acceptsGeneralFiles: visible.has(PUBLIC_UPLOAD_FIELD),
    submitMode: canResubmit ? "resubmission" : canReceipt ? "receipt" : null,
    documents,
  };
}
