// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db } from "@/lib/db";
import { attachments, boards, boardStatuses, cards, cardActivity, type User } from "@/lib/db/schema";
import { canEditBoard, lockLiveBoardWriter } from "@/lib/authz";
import { maybeArchive } from "@/lib/archive";
import { absPath } from "@/lib/attachments";
import { pdfBytesSigned, portalLockGate, recordDecisionHash } from "@/lib/application-portal/review";
import { verifyStoredApplicationPdf } from "@/lib/application-portal/verify";

export class LockGateError extends Error {
    constructor(message: string, readonly unsigned = false) { super(message); }
}

/**
 * Dauerhafte Sperre einer Antragskarte. Für Anträge aus dem Antragsportal gilt
 * zusätzlich: Antrags-PDF fertig, aktueller Antragsbescheid vorhanden; ein noch
 * nicht signierter Bescheid muss ausdrücklich bestätigt werden (`acknowledgeUnsigned`).
 */
export async function lockApplicationCard(user: User, cardId: number, expectedStatusId: number, options: { acknowledgeUnsigned?: boolean; expectedBoardId?: number; sessionVersion?: number } = {}) {
    if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647 || !Number.isSafeInteger(expectedStatusId))
        throw new Error("Ungültige Karte.");
    const [preview] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    // Erst die Berechtigung, dann die Portal-Prüfungen: Deren Meldungen (PDF-Stand,
    // Bescheid, Signatur) dürfen Personen ohne Schreibzugriff nicht erreichen.
    const [previewBoard] = preview ? await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, preview.boardId))) : [];
    // REST/MCP: eine boardbeschränkte Freigabe gilt nur für das Board, gegen das sie geprüft wurde.
    if (!preview || options.expectedBoardId != null && preview.boardId !== options.expectedBoardId) throw new Error("Karte nicht verfügbar.");
    if (!previewBoard?.isApplicationBoard || previewBoard.inventoryBoardId != null || !await canEditBoard(user, previewBoard))
        throw new Error("Kein Schreibzugriff auf dieses Antragsboard.");
    // Spalte vor allen Portal-Prüfungen: Nur ein echter Sperrversuch (aktuelle Sperrspalte)
    // erfährt, warum die Sperre scheitert — kein Orakel über Rückzug, PDF-, Bescheid- oder Signaturstand.
    if (preview.archivedAt != null) throw new LockGateError("Eine archivierte Karte kann nicht gesperrt werden.");
    if (preview.statusId !== expectedStatusId) throw new LockGateError("Die Spalte wurde geändert. Bitte neu laden.");
    if (!preview.lockedAt) {
        const [lockColumn] = await db.select({ id: boardStatuses.id }).from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, expectedStatusId), eq(boardStatuses.boardId, previewBoard.id), eq(boardStatuses.isLockColumn, true))));
        if (!lockColumn) throw new LockGateError("Die Spalte wurde geändert. Bitte neu laden.");
    }
    if (!preview.lockedAt && preview.withdrawnAt) throw new LockGateError("Der Antrag wurde zurückgezogen und kann nicht mehr gesperrt werden.");
    const gate = !preview.lockedAt ? await portalLockGate(preview, db, { checkSignature: false }) : null;
    if (gate?.blocking.length) throw new LockGateError(gate.blocking.join(" "));
    if (!preview.lockedAt && previewBoard.rejectedStatusId != null && preview.statusId === previewBoard.rejectedStatusId && (gate != null || preview.applicationDecision != null) && preview.applicationDecision !== "rejected") {
        throw new LockGateError("In der Spalte „Abgelehnt“ kann nur ein Antrag mit Ablehnungsbescheid gesperrt werden.");
    }
    // Bescheid, Prüfsumme und Signaturstand vor der Transaktion lesen (keine Datei-IO und
    // kein PDF-Parsen unter Sperren). Unter der Sperre wird nur die Identität erneut geprüft.
    const [decision] = gate ? await db.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, "decision"))) : [];
    const decisionBytes = decision ? await readFile(absPath(decision.path)) : null;
    // Nur den dokumentierten Bescheid sperren: veränderte Bytes erhalten keine neue Prüfsumme.
    if (decision && decisionBytes && !(await verifyStoredApplicationPdf(decision.id, decisionBytes)))
        throw new LockGateError("Der gespeicherte Antragsbescheid stimmt nicht mit der dokumentierten Prüfsumme überein. Bitte den Bescheid neu erzeugen.");
    const unsigned = !!decisionBytes && !(await pdfBytesSigned(decisionBytes));
    if (unsigned && !options.acknowledgeUnsigned) throw new LockGateError("Der Antragsbescheid ist noch nicht signiert. Bitte signieren oder das Sperren ohne Signatur ausdrücklich bestätigen.", true);
    await db.transaction(async (tx) => {
        const [identity] = await tx.select({ boardId: cards.boardId }).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
        if (!identity || options.expectedBoardId != null && identity.boardId !== options.expectedBoardId)
            throw new Error("Karte nicht verfügbar.");
        // Person und Board unter Sperre live lesen: Eine Deaktivierung, Herabstufung oder entzogene
        // Freigabe während der (langsamen) Bescheidprüfung verhindert die unwiderrufliche Sperre.
        const live = await lockLiveBoardWriter(tx, user.id, identity.boardId, options.expectedBoardId, options.sessionVersion);
        const board = live?.board;
        if (!live || !board?.isApplicationBoard || board.inventoryBoardId != null)
            throw new Error("Kein Schreibzugriff auf dieses Antragsboard.");
        const [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, and(eq(cards.id, cardId), eq(cards.boardId, board.id)))).for("update");
        if (!card)
            throw new Error("Karte nicht verfügbar.");
        if (card.archivedAt != null)
            throw new LockGateError("Eine archivierte Karte kann nicht gesperrt werden.");
        if (card.lockedAt) {
            if (card.statusId !== expectedStatusId) throw new LockGateError("Die Spalte wurde geändert. Bitte neu laden.");
            return;
        }
        // Rückzug oder Ersatzantrag während der Prüfung: nie einen zurückgezogenen Antrag sperren.
        if (card.withdrawnAt)
            throw new LockGateError("Der Antrag wurde zurückgezogen und kann nicht mehr gesperrt werden.");
        const [status] = await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, card.statusId), eq(boardStatuses.isLockColumn, true)))).for("share");
        if (!status || card.statusId !== expectedStatusId)
            throw new LockGateError("Die Spalte wurde geändert. Bitte neu laden.");
        if (board.rejectedStatusId != null && card.statusId === board.rejectedStatusId && (gate != null || card.applicationDecision != null) && card.applicationDecision !== "rejected") {
            throw new LockGateError("In der Spalte „Abgelehnt“ kann nur ein Antrag mit Ablehnungsbescheid gesperrt werden.");
        }
        if (gate) {
            // Ohne Datei-IO unter den Sperren: Signaturstand und Bytes stammen von außerhalb;
            // die Identitätsprüfung unten stellt sicher, dass es derselbe Bescheid ist.
            const fresh = await portalLockGate(card, tx, { checkSignature: false });
            if (fresh?.blocking.length) throw new LockGateError(fresh.blocking.join(" "));
            const [current] = await tx.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, "decision"))).for("update");
            if (!current || !decision || current.id !== decision.id || current.path !== decision.path) throw new LockGateError("Der Antragsbescheid wurde gerade geändert. Bitte neu laden.");
            if (decisionBytes) await recordDecisionHash(cardId, current.id, decisionBytes, tx);
        }
        await tx.update(cards).set({ lockedAt: new Date(), lockedBy: live.user.id, updatedAt: new Date() }).where(eq(cards.id, card.id));
        await tx.insert(cardActivity).values({ cardId: card.id, userId: live.user.id, type: "locked", detail: unsigned ? "Karte dauerhaft gesperrt und öffentlicher Status bestätigt (Bescheid ohne Signatur bestätigt)" : "Karte dauerhaft gesperrt und öffentlicher Status bestätigt" });
    });
    // The database trigger queues the archive in the lock transaction.
    // This post-commit call only accelerates delivery; the worker survives a lost call.
    // Shared by UI, REST and MCP, and idempotent for an already locked card.
    await maybeArchive(cardId);
}
