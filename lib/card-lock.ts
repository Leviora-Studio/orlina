// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { and, eq } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import { db } from "@/lib/db";
import { attachments, boards, boardStatuses, cards, cardActivity, type User } from "@/lib/db/schema";
import { canEditBoard } from "@/lib/authz";
import { maybeArchive } from "@/lib/archive";
import { absPath } from "@/lib/attachments";
import { pdfBytesSigned, portalLockGate, recordDecisionHash } from "@/lib/application-portal/review";

export class LockGateError extends Error {
    constructor(message: string, readonly unsigned = false) { super(message); }
}

/**
 * Dauerhafte Sperre einer Antragskarte. Für Anträge aus dem Antragsportal gilt
 * zusätzlich: Antrags-PDF fertig, aktueller Antragsbescheid vorhanden; ein noch
 * nicht signierter Bescheid muss ausdrücklich bestätigt werden (`acknowledgeUnsigned`).
 */
export async function lockApplicationCard(user: User, cardId: number, expectedStatusId: number, options: { acknowledgeUnsigned?: boolean } = {}) {
    if (!Number.isSafeInteger(cardId) || cardId < 1 || cardId > 2147483647 || !Number.isSafeInteger(expectedStatusId))
        throw new Error("Ungültige Karte.");
    const [preview] = await db.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    // Erst die Berechtigung, dann die Portal-Prüfungen: Deren Meldungen (PDF-Stand,
    // Bescheid, Signatur) dürfen Personen ohne Schreibzugriff nicht erreichen.
    const [previewBoard] = preview ? await db.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, preview.boardId))) : [];
    if (!preview || !previewBoard?.isApplicationBoard || previewBoard.inventoryBoardId != null || !await canEditBoard(user, previewBoard))
        throw new Error("Kein Schreibzugriff auf dieses Antragsboard.");
    if (!preview.lockedAt && preview.withdrawnAt) throw new LockGateError("Der Antrag wurde zurückgezogen und kann nicht mehr gesperrt werden.");
    const gate = !preview.lockedAt ? await portalLockGate(preview, db, { checkSignature: false }) : null;
    if (gate?.blocking.length) throw new LockGateError(gate.blocking.join(" "));
    // Bescheid, Prüfsumme und Signaturstand vor der Transaktion lesen (keine Datei-IO und
    // kein PDF-Parsen unter Sperren). Unter der Sperre wird nur die Identität erneut geprüft.
    const [decision] = gate ? await db.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, "decision"))) : [];
    const decisionBytes = decision ? await readFile(absPath(decision.path)) : null;
    const unsigned = !!decisionBytes && !(await pdfBytesSigned(decisionBytes));
    if (unsigned && !options.acknowledgeUnsigned) throw new LockGateError("Der Antragsbescheid ist noch nicht signiert. Bitte signieren oder das Sperren ohne Signatur ausdrücklich bestätigen.", true);
    await db.transaction(async (tx) => {
        const [identity] = await tx.select({ boardId: cards.boardId }).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
        if (!identity)
            throw new Error("Karte nicht verfügbar.");
        const [board] = await tx.select().from(boards).where(trashAnd(activeRows.boards, eq(boards.id, identity.boardId))).for("share");
        if (!board?.isApplicationBoard || board.inventoryBoardId != null || !await canEditBoard(user, board))
            throw new Error("Kein Schreibzugriff auf dieses Antragsboard.");
        const [card] = await tx.select().from(cards).where(trashAnd(activeRows.cards, and(eq(cards.id, cardId), eq(cards.boardId, board.id)))).for("update");
        if (!card)
            throw new Error("Karte nicht verfügbar.");
        if (card.lockedAt)
            return;
        // Rückzug oder Ersatzantrag während der Prüfung: nie einen zurückgezogenen Antrag sperren.
        if (card.withdrawnAt)
            throw new LockGateError("Der Antrag wurde zurückgezogen und kann nicht mehr gesperrt werden.");
        const [status] = await tx.select().from(boardStatuses).where(trashAnd(activeRows.boardStatuses, and(eq(boardStatuses.id, card.statusId), eq(boardStatuses.isLockColumn, true)))).for("share");
        if (!status || card.statusId !== expectedStatusId)
            throw new Error("Die Spalte wurde geändert. Bitte neu laden.");
        if (gate) {
            // Ohne Datei-IO unter den Sperren: Signaturstand und Bytes stammen von außerhalb;
            // die Identitätsprüfung unten stellt sicher, dass es derselbe Bescheid ist.
            const fresh = await portalLockGate(card, tx, { checkSignature: false });
            if (fresh?.blocking.length) throw new LockGateError(fresh.blocking.join(" "));
            const [current] = await tx.select().from(attachments).where(and(eq(attachments.cardId, cardId), eq(attachments.kind, "decision"))).for("update");
            if (!current || !decision || current.id !== decision.id || current.path !== decision.path) throw new LockGateError("Der Antragsbescheid wurde gerade geändert. Bitte neu laden.");
            if (decisionBytes) await recordDecisionHash(cardId, current.id, decisionBytes, tx);
        }
        await tx.update(cards).set({ lockedAt: new Date(), lockedBy: user.id, updatedAt: new Date() }).where(eq(cards.id, card.id));
        await tx.insert(cardActivity).values({ cardId: card.id, userId: user.id, type: "locked", detail: unsigned ? "Karte dauerhaft gesperrt und öffentlicher Status bestätigt (Bescheid ohne Signatur bestätigt)" : "Karte dauerhaft gesperrt und öffentlicher Status bestätigt" });
    });
    // The database trigger queues the archive in the lock transaction.
    // This post-commit call only accelerates delivery; the worker survives a lost call.
    // Shared by UI, REST and MCP, and idempotent for an already locked card.
    await maybeArchive(cardId);
}
