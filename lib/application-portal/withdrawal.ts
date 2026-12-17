// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio

// Rückzug eines Antrags durch die Antragstellenden (docs/ANTRAGSPORTAL_PLAN.md, Phase 8).
// Möglich von der Einreichung bis zur Kartensperre. Offene, noch nicht behandelte
// Finanz-Unter-TOPs offener Sitzungen werden dabei auf „Zurückgezogen“ gesetzt.
import { and, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { applicationVersions, boards, cardActivity, cards, meetings, meetingTopics, type Board, type Card } from "@/lib/db/schema";
import { activeRows } from "@/lib/trash-visibility";
import { boardRoleIssues, isPublicFinalStatus } from "@/lib/application-board-roles";
import { resolveApplicationCardId } from "@/lib/public-status";
import { sanitizeMultiLine } from "@/lib/text";
import { touchMeeting } from "@/lib/meetings/service";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class WithdrawalError extends Error {}
export const MAX_WITHDRAWAL_REASON = 1_000;

/**
 * Markiert die (gesperrte Zeile der) Karte als zurückgezogen und koppelt die Sitzung.
 * Der Aufrufer hält die Kartenzeile mit FOR UPDATE.
 */
export async function withdrawCardTx(tx: Tx, card: Card, input: { reason: string | null; source: "applicant" | "replacement" }) {
  if (card.lockedAt) throw new WithdrawalError("Über den Antrag wurde bereits entschieden. Ein Rückzug ist nicht mehr möglich.");
  if (card.withdrawnAt) throw new WithdrawalError("Der Antrag wurde bereits zurückgezogen.");
  const now = new Date();
  await tx.update(cards).set({ withdrawnAt: now, withdrawalReason: input.reason, withdrawalSource: input.source, updatedAt: now }).where(eq(cards.id, card.id));
  await tx.insert(cardActivity).values({ cardId: card.id, userId: null, type: "withdrawn", detail: input.reason ? `Vom Antragsteller zurückgezogen: ${input.reason}` : "Vom Antragsteller zurückgezogen (ohne Begründung)" });
  // Sitzungskopplung: nur offene Sitzungen und noch nicht behandelte, nicht weitergegebene TOPs.
  const topics = await tx.select({ id: meetingTopics.id, meetingId: meetingTopics.meetingId }).from(meetingTopics)
    .innerJoin(meetings, and(activeRows.meetings, eq(meetings.id, meetingTopics.meetingId)))
    .where(and(activeRows.meetingTopics, eq(meetingTopics.financeCardId, card.id), eq(meetingTopics.isFinanceItem, true), ne(meetings.state, "closed"), notInArray(meetingTopics.state, ["treated", "withdrawn"]), eq(meetingTopics.transferred, false)));
  for (const meetingId of [...new Set(topics.map((topic) => topic.meetingId).filter((id): id is number => id != null))]) {
    await touchMeeting(tx, meetingId);
    await tx.update(meetingTopics).set({ state: "withdrawn" }).where(inArray(meetingTopics.id, topics.filter((topic) => topic.meetingId === meetingId).map((topic) => topic.id)));
  }
  const skipped = await tx.select({ id: meetingTopics.id }).from(meetingTopics)
    .where(and(activeRows.meetingTopics, eq(meetingTopics.financeCardId, card.id), eq(meetingTopics.isFinanceItem, true), sql`${meetingTopics.state} <> 'withdrawn'`, eq(meetingTopics.transferred, false)));
  if (skipped.length) await tx.insert(cardActivity).values({ cardId: card.id, userId: null, type: "withdrawn", detail: "Hinweis: Der Antrag ist in einer abgeschlossenen Sitzung oder als bereits behandelter TOP eingeplant; diese TOPs bleiben unverändert." });
  return { topics: topics.length };
}

export type WithdrawalGate = { allowed: true } | { allowed: false; reason: string };

type Reader = Pick<typeof db, "select">;

/**
 * Darf zurückgezogen werden? Verbindlich nur innerhalb der Transaktion mit gesperrter
 * Kartenzeile (FOR UPDATE) und Boardzeile (FOR SHARE); ohne Sperren nur als Anzeige.
 */
export async function withdrawalGateTx(reader: Reader, card: Pick<Card, "lockedAt" | "withdrawnAt" | "publicStatusId">, board: Board | undefined): Promise<WithdrawalGate> {
  if (card.withdrawnAt) return { allowed: false, reason: "Der Antrag wurde bereits zurückgezogen." };
  if (card.lockedAt) return { allowed: false, reason: "Über deinen Antrag wurde bereits entschieden. Ein Rückzug ist nicht mehr möglich." };
  if (!board?.isApplicationBoard) return { allowed: false, reason: "Für diesen Antrag ist kein Rückzug über den Status-Link möglich." };
  if (board.closedAt) return { allowed: false, reason: "Ein Rückzug ist für diesen Antrag nicht mehr möglich, weil das Haushaltsjahr abgeschlossen ist. Bitte wende dich an das Gremium." };
  if ((await boardRoleIssues(board, reader)).length) return { allowed: false, reason: "Ein Rückzug ist für diesen Antrag derzeit nicht möglich. Bitte wende dich an das Gremium." };
  // Abschluss- oder aktive Archivspalte (bestätigter öffentlicher Status): kein Rückzug mehr.
  if (await isPublicFinalStatus(board, card.publicStatusId, reader)) return { allowed: false, reason: "Ein Rückzug ist für diesen Antrag nicht mehr möglich. Bitte wende dich an das Gremium." };
  return { allowed: true };
}

/** Anzeige auf der Statusseite und Start von „Neu stellen“ (ohne Sperren). */
export async function withdrawalGate(card: Pick<Card, "boardId" | "lockedAt" | "withdrawnAt" | "publicStatusId">): Promise<WithdrawalGate> {
  const [board] = await db.select().from(boards).where(and(activeRows.boards, eq(boards.id, card.boardId)));
  return withdrawalGateTx(db, card, board);
}

/** Kartenzeile ist bereits FOR UPDATE gesperrt; sperrt das Board und prüft den Rückzug verbindlich. */
export async function assertWithdrawalAllowedTx(tx: Tx, card: Card) {
  const [board] = await tx.select().from(boards).where(and(activeRows.boards, eq(boards.id, card.boardId))).for("share");
  const gate = await withdrawalGateTx(tx, card, board);
  if (!gate.allowed) throw new WithdrawalError(gate.reason);
}

/** Rückzug über den Status-Link. */
export async function withdrawApplication(statusToken: string, input: { reason: unknown; accepted: boolean }) {
  if (!input.accepted) throw new WithdrawalError("Bitte bestätige, dass du deinen Antrag verbindlich zurückziehst.");
  const reason = sanitizeMultiLine(input.reason).trim().slice(0, MAX_WITHDRAWAL_REASON) || null;
  const cardId = await resolveApplicationCardId(statusToken);
  if (!cardId) throw new WithdrawalError("Antrag nicht gefunden.");
  const [preview] = await db.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId)));
  if (!preview) throw new WithdrawalError("Antrag nicht gefunden.");
  // Wie Änderung und Neu-Stellen nur für Anträge aus dem Antragsportal (die Statusseite
  // bietet den Rückzug auch nur dort an); manuell oder per Upload-Formular angelegte
  // Karten lassen sich über einen direkten Aufruf nicht zurückziehen.
  const [portalVersion] = await db.select({ id: applicationVersions.id }).from(applicationVersions).where(eq(applicationVersions.cardId, cardId)).limit(1);
  if (!portalVersion) throw new WithdrawalError("Für diesen Antrag ist kein Rückzug über den Status-Link möglich.");
  const gate = await withdrawalGate(preview);
  if (!gate.allowed) throw new WithdrawalError(gate.reason);
  await db.transaction(async (tx) => {
    const [card] = await tx.select().from(cards).where(and(activeRows.cards, eq(cards.id, cardId))).for("update");
    if (!card) throw new WithdrawalError("Antrag nicht gefunden.");
    await assertWithdrawalAllowedTx(tx, card);
    await withdrawCardTx(tx, card, { reason, source: "applicant" });
  });
}
