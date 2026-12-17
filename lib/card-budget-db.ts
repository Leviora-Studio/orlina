import { activeRows } from "@/lib/trash-visibility";
import { and as trashAnd } from "drizzle-orm";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { accounts, boards, cards, cardBudgetPositions, type Card } from "@/lib/db/schema";
import { boardAllowedAccountIds } from "@/lib/fiscal-years";
import { withinGrandfathered } from "@/lib/card-budget-plan-db";
import { internalCardColumns } from "@/lib/db/internal-columns";
import { AMOUNT_KEYS, BUDGET_FIELDS, budgetPositionsInputSchema, budgetTotals, budgetTitles, canReturnToSingle, type BudgetPosition } from "@/lib/card-budget";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class BudgetValidationError extends Error {}

export async function loadBudgetPositions(cardId: number, tx: Tx | typeof db = db) {
  return tx.select().from(cardBudgetPositions).where(trashAnd(activeRows.cardBudgetPositions, eq(cardBudgetPositions.cardId, cardId))).orderBy(asc(cardBudgetPositions.position));
}

/** Revisions and position rows must describe the same committed budget. */
export async function loadBudgetSnapshot(cardId: number) {
  return db.transaction(async tx => {
    // Ohne öffentlichen Status-Token: Der Schnappschuss wird in interne Ansichten gereicht.
    const [card] = await tx.select(internalCardColumns).from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId)));
    if (!card) throw new BudgetValidationError("Karte nicht gefunden.");
    return { card, rows: await loadBudgetPositions(cardId, tx) };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/** Batch display-only projection. Never use these strings for allocations. */
export async function budgetDisplayForCards(cardIds: number[]) {
  const result = new Map<number, { budgetTitle: string | null; accountName: string }>();
  if (!cardIds.length) return result;
  const rows = await db.select({ cardId: cardBudgetPositions.cardId, budgetTitle: cardBudgetPositions.budgetTitle, accountName: accounts.name }).from(cardBudgetPositions).innerJoin(accounts, trashAnd(activeRows.accounts, eq(accounts.id, cardBudgetPositions.accountId))).where(trashAnd(activeRows.cardBudgetPositions, inArray(cardBudgetPositions.cardId, cardIds))).orderBy(asc(cardBudgetPositions.position));
  const grouped = new Map<number, typeof rows>();
  for (const row of rows) { const group = grouped.get(row.cardId) ?? []; group.push(row); grouped.set(row.cardId, group); }
  for (const [id, group] of grouped) result.set(id, { budgetTitle: budgetTitles(group), accountName: [...new Set(group.map((r) => r.accountName))].join(", ") });
  return result;
}

/** Die Karte liegt inzwischen auf einem anderen Board (z. B. Jahresübertrag). */
export class BudgetCardMovedError extends Error {}

/** Call inside the same transaction as the card update, never before it. */
export async function guardBudgetCardUpdate(tx: Tx, cardId: number, update: Partial<typeof cards.$inferInsert>, expectedBoardId?: number) {
  const [fresh] = await tx.select().from(cards).where(trashAnd(activeRows.cards, eq(cards.id, cardId))).for("update");
  if (!fresh) throw new BudgetValidationError("Karte nicht gefunden.");
  // Zuerst die Board-Identität: Zustandsmeldungen (Sperre, Modus) einer Karte auf einem
  // fremden Board dürfen nicht nach außen gelangen.
  if (expectedBoardId != null && fresh.boardId !== expectedBoardId) throw new BudgetCardMovedError();
  if (fresh.lockedAt && Object.keys(update).some(key=>!["statusId","position","updatedAt","doneSince"].includes(key))) throw new BudgetValidationError("Diese Karte ist dauerhaft gesperrt. Nur Spaltenwechsel bleiben möglich.");
  if (Object.keys(BUDGET_FIELDS).some((key) => key in update)) {
    if (fresh.budgetMode === "positions") throw new BudgetValidationError("Beträge, Haushaltstitel und Konten werden über die Haushaltspositionen bearbeitet; Gesamtsummen sind automatisch berechnet.");
    update.budgetRevision = fresh.budgetRevision + 1;
  }
  return fresh;
}

export async function writeBudgetPositions(tx: Tx, card: Card, input: unknown, revision: number, visible: Set<string>) {
  if (card.lockedAt) throw new BudgetValidationError("Diese Karte ist dauerhaft gesperrt.");
  if (revision !== card.budgetRevision) throw new BudgetValidationError("Die Haushaltsdaten wurden inzwischen geändert. Bitte vor dem Speichern neu laden; dein Entwurf bleibt erhalten.");
  const parsed = budgetPositionsInputSchema.safeParse(input);
  if (!parsed.success) throw new BudgetValidationError(parsed.error.issues[0]?.message ?? "Ungültige Positionen. Jede Position benötigt ein Konto.");
  if (!visible.has("budget_title") || !visible.has("account")) throw new BudgetValidationError("Haushaltstitel und Konto müssen auf dem Board aktiviert sein.");
  // Ausgeblendete Beträge dürfen gar nicht mitgeschickt werden – auch nicht mit
  // dem gespeicherten Wert. Sonst verriete die Antwort per Vergleich den Wert.
  for (const row of parsed.data) {
    const hidden = AMOUNT_KEYS.find((key) => !visible.has(BUDGET_FIELDS[key]) && row[key] !== undefined);
    if (hidden) throw new BudgetValidationError(`Feld '${BUDGET_FIELDS[hidden]}' ist auf diesem Board nicht aktiviert.`);
  }
  const old = await loadBudgetPositions(card.id, tx);
  const existing = new Map(old.map((r) => [r.id, r]));
  const rows: BudgetPosition[] = parsed.data.map((row, index) => {
    const before = existing.get(row.id) ?? (card.budgetMode === "single" && index === 0 ? card : null);
    return { ...row, ...Object.fromEntries(AMOUNT_KEYS.map((key) => [key, row[key] === undefined ? before?.[key] ?? null : row[key]])) } as BudgetPosition;
  });
  // IDs are globally unique. Reject copied IDs from another card as validation
  // errors, rather than exposing a constraint failure after deleting old rows.
  // All rows count, including positions of cards in the recycle bin.
  const usedIds = await tx.select({ cardId: cardBudgetPositions.cardId }).from(cardBudgetPositions)
    .where(inArray(cardBudgetPositions.id, rows.map((row) => row.id)));
  if (usedIds.some((row) => row.cardId !== card.id))
    throw new BudgetValidationError("Eine Positions-ID wird bereits verwendet. Für neue Positionen bitte neue UUIDs vergeben.");
  // Hidden fields must not be writable indirectly through row replacement.
  for (const row of rows) {
    const before = existing.get(row.id) ?? (card.budgetMode === "single" && row === rows[0] ? card : null);
    for (const [key, field] of Object.entries(BUDGET_FIELDS) as [keyof typeof BUDGET_FIELDS, string][]) {
      if (!visible.has(field) && row[key] !== (before?.[key] ?? null)) throw new BudgetValidationError(`Feld '${field}' ist auf diesem Board nicht aktiviert.`);
    }
  }
  for (const row of old.filter((r) => !rows.some((n) => n.id === r.id))) {
    if (Object.entries(BUDGET_FIELDS).some(([key, field]) => !visible.has(field) && row[key as keyof BudgetPosition] != null)) throw new BudgetValidationError("Position enthält ausgeblendete Felder und kann nicht entfernt werden.");
  }
  // The editor prefills position 1 from the card, but visible fields may already
  // be edited before the first save. Revision and hidden-field checks above
  // still protect concurrent changes and values the user cannot edit.
  const ids = [...new Set(rows.map((r) => r.accountId))];
  const valid = await tx.select({ id: accounts.id }).from(accounts).where(trashAnd(activeRows.accounts, inArray(accounts.id, ids))).for("key share");
  if (valid.length !== ids.length) throw new BudgetValidationError("Ein ausgewähltes Konto existiert nicht mehr. Bitte für jede Position ein gültiges Konto wählen.");
  // Wie beim direkten Konto und der Einplanung: nur die Konten des Boards (Auswahl, sonst Haushaltsjahr).
  // Bereits gespeicherte Konten bleiben so oft zulässig, wie sie schon vorkommen.
  const [board] = await tx.select({ id: boards.id, fiscalYearId: boards.fiscalYearId }).from(boards).where(eq(boards.id, card.boardId));
  const allowed = board ? await boardAllowedAccountIds(board, tx) : [];
  const stored = old.length ? old.map((r) => ({ accountId: r.accountId })) : card.accountId != null ? [{ accountId: card.accountId }] : [];
  if (allowed !== null && !withinGrandfathered(rows, stored, allowed)) throw new BudgetValidationError("Bitte nur Konten wählen, die für dieses Board freigegeben sind.");
  let totals;
  try { totals = budgetTotals(rows); } catch (e) { throw new BudgetValidationError((e as Error).message); }
  const single = canReturnToSingle(rows);
  await tx.delete(cardBudgetPositions).where(eq(cardBudgetPositions.cardId, card.id));
  if (!single) await tx.insert(cardBudgetPositions).values(rows.map((r, position) => ({ ...r, cardId: card.id, position })));
  await tx.update(cards).set({ ...totals, budgetMode: single ? "single" : "positions", budgetTitle: single ? rows[0].budgetTitle : null, accountId: single ? rows[0].accountId : null, budgetRevision: card.budgetRevision + 1, updatedAt: new Date() }).where(eq(cards.id, card.id));
  return { rows: single ? [] : rows, single, totals, revision: card.budgetRevision + 1 };
}
