// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Haushaltstitel je Antragsposition (Migration 0131): Schreiben, Abgleich mit genehmigten
// Beträgen, Übernahme in neue Fassungen, Bescheid, öffentliche Sicht und Korrektur nach Sperre.
// Nur gegen eine isolierte, migrierte Testdatenbank mit temporärem Upload-Verzeichnis.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { withFormModule } from "./helpers/form-module";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { createBoardFromTemplate } from "../lib/boards";
import { createDraft, createDraftFromCard, loadDraft, saveDraft } from "../lib/application-portal/drafts";
import { draftState, submitDraft } from "../lib/application-portal/submission";
import { currentVersion, draftFromVersion, versionItems, versionPayload } from "../lib/application-portal/versions";
import { getApplicationSettings } from "../lib/application-portal/settings";
import { fillApprovedAmounts, generateDecision, loadReview } from "../lib/application-portal/review";
import { setApprovedAmount } from "../lib/application-portal/review";
import { portalPublicView } from "../lib/application-portal/public-view";
import { writeBudgetPlan } from "../lib/card-budget-plan-db";
import { lockApplicationCard } from "../lib/card-lock";
import { CardFrozenError } from "../lib/card-freeze";
import { emptyDraft, type DraftData } from "../lib/application-portal/model";

after(() => pool.end());

async function rejectsDb(promise: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(promise, (error: unknown) => { const e = error as { message?: string; cause?: { message?: string } }; return pattern.test(`${e.message} ${e.cause?.message ?? ""}`); });
}

const data: DraftData = {
  ...emptyDraft(),
  applicant: { name: "Erika Muster", email: "erika@example.org" },
  event: { title: "Sommerfest", date: "2027-06-01", place: "Campus", participants: 120, description: "Fest." },
  items: [
    { id: "a", label: "Grill", amountCents: 2500, invoice: true, productName: "", productUrl: "https://shop.example.org/grill", offers: [], offerReason: "" },
    { id: "b", label: "Würstchen", amountCents: 6000, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" },
  ],
  invoiceChosen: true, receiptConfirmed: true,
  payee: { holder: "Erika Muster", iban: "DE89370400440532013000", bank: "Testbank", reason: "Einkauf im Supermarkt" },
};

test("item planning: per-item titles, approved sync, carry-over, decision, public view and locked correction", { timeout: 240_000 }, () => withFormModule("finance", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [admin] = await db.insert(s.users).values({ username: `plan-admin-${suffix}`, role: "admin" }).returning();
  const [reader] = await db.insert(s.users).values({ username: `plan-reader-${suffix}`, role: "user" }).returning();
  const [finance] = await db.insert(s.financeBoards).values({ name: `Plan ${suffix}`, ownerId: admin.id }).returning();
  await db.insert(s.financePlanItems).values([
    { financeBoardId: finance.id, haushaltstitel: "1200", title: "Veranstaltungen" },
    { financeBoardId: finance.id, haushaltstitel: "1300", title: "Verpflegung" },
    { financeBoardId: finance.id, haushaltstitel: "1400", title: "Material" },
  ]);
  const [account] = await db.insert(s.accounts).values({ name: `Konto ${suffix}`, financeBoardId: finance.id }).returning();
  const [template] = await db.insert(s.boardTemplates).values({ name: `Plan ${suffix}` }).returning();
  await db.insert(s.boardTemplateStatuses).values([
    { templateId: template.id, name: "Eingegangen", position: 0, allowsAmendment: true },
    { templateId: template.id, name: "Angenommen", position: 1, isLockColumn: true, isReceiptTrigger: true },
    { templateId: template.id, name: "Abgelehnt", position: 2, isLockColumn: true, role: "rejected" },
    { templateId: template.id, name: "Quittungen", position: 3, role: "receipt_target" },
    { templateId: template.id, name: "Bezahlt", position: 4, role: "completed" },
    { templateId: template.id, name: "Verfallen", position: 5, role: "expired" },
    { templateId: template.id, name: "Zurückgezogen", position: 6, role: "withdrawn" },
  ]);
  const boardId = await createBoardFromTemplate(admin.id, `Plan ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "student_card", "receipts"] });
  const statuses = await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, boardId));
  const status = (name: string) => statuses.find((row) => row.name === name)!;
  await db.insert(s.boardAccess).values({ boardId, userId: reader.id, accessLevel: "read" });
  const [location] = await db.insert(s.locations).values({ name: `Plan ${suffix}`, module: "finance", enabled: true, targetBoardId: boardId, targetStatusId: status("Eingegangen").id }).returning();
  const settings = await getApplicationSettings();
  const plan = async (cardId: number) => (await db.select().from(s.cardBudgetPlans).where(eq(s.cardBudgetPlans.cardId, cardId)))[0];
  const cardRow = async (cardId: number) => (await db.select().from(s.cards).where(eq(s.cards.id, cardId)))[0];
  try {
    const token = await createDraft(new File([Buffer.from("%PDF-1.4 card")], "ausweis.pdf", { type: "application/pdf" }));
    const draft = (await loadDraft(token))!;
    await saveDraft(token, draft.revision, data, location.id);
    const state = await draftState(token);
    const submitted = await submitDraft(token, { revision: state.draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: true });
    const cardId = submitted.cardId;
    const version = (await currentVersion(cardId))!;
    const [grill, sausages] = await versionItems(version.id);

    // Schreiben: Positionsbezug, Betrag folgt der Position (nicht der Eingabe), Leser abgewiesen.
    const rows = (grillTitle: string, sausageTitle: string) => [
      { itemId: grill.id, amount: "1", budgetTitle: grillTitle, accountId: account.id },
      { itemId: sausages.id, amount: "1", budgetTitle: sausageTitle, accountId: account.id },
    ];
    await assert.rejects(writeBudgetPlan(reader, cardId, 0, rows("1200", "1300"), { explicitItems: true, confirmAccountChange: true }), /Schreibzugriff/);
    await assert.rejects(writeBudgetPlan(admin, cardId, 0, rows("1200", "9999"), { explicitItems: true, confirmAccountChange: true }), /Haushaltstitel/);
    let revision = await writeBudgetPlan(admin, cardId, 0, rows("1200", "1300"), { explicitItems: true, confirmAccountChange: true });
    assert.deepEqual((await plan(cardId)).allocations.map((row) => [row.itemId, row.amount, row.budgetTitle]), [[grill.id, 2500, "1200"], [sausages.id, 6000, "1300"]]);
    await assert.rejects(writeBudgetPlan(admin, cardId, revision, [{ itemId: grill.id, amount: "1", budgetTitle: "1200", accountId: account.id }, { itemId: grill.id, amount: "1", budgetTitle: "1300", accountId: account.id }], { explicitItems: true, confirmAccountChange: true }), /nur ein Haushaltstitel/);
    // Datenbankschutz: Positionen anderer Karten werden abgewiesen.
    await rejectsDb(db.update(s.cardBudgetPlans).set({ allocations: [{ amount: 1, budgetTitle: "1200", accountId: account.id, itemId: 2147483000 }] }).where(eq(s.cardBudgetPlans.cardId, cardId)), /Positionen dieses Antrags/);

    // Genehmigte Beträge passen die Einplanung derselben Position an (ohne neue Revision).
    await setApprovedAmount(admin, cardId, sausages.id, 4000);
    assert.equal((await plan(cardId)).allocations.find((row) => row.itemId === sausages.id)!.amount, 4000);
    assert.equal((await plan(cardId)).revision, revision);
    await setApprovedAmount(admin, cardId, sausages.id, null);
    assert.equal((await plan(cardId)).allocations.find((row) => row.itemId === sausages.id)!.amount, 6000, "cleared approval falls back to the requested amount");

    // REST/MCP kennen keinen Positionsbezug: er wird aus dem gespeicherten Stand übernommen.
    revision = await writeBudgetPlan(admin, cardId, revision, [{ amount: "25", budgetTitle: "1400", accountId: account.id }, { amount: "60", budgetTitle: "1300", accountId: account.id }], { confirmAccountChange: true });
    assert.deepEqual((await plan(cardId)).allocations.map((row) => [row.itemId, row.budgetTitle]), [[grill.id, "1400"], [sausages.id, "1300"]]);

    // Öffentliche Sicht: Titel mit Bezeichnung, kein Konto.
    let view = (await portalPublicView(submitted.statusToken))!;
    assert.deepEqual(view.items.map((item) => item.budgetTitle), ["1400 — Material", "1300 — Verpflegung"]);
    assert.equal(JSON.stringify(view).includes(account.name), false, "accounts stay internal");

    // Neue Fassung: unveränderte Positionen behalten Konto und Titel, geänderte entfallen.
    const v1Items = await versionItems(version.id);
    const amendmentData = draftFromVersion(version, v1Items);
    amendmentData.items = [{ ...amendmentData.items[0], amountCents: 2900 }, { ...amendmentData.items[1], label: "Grillgut" }];
    const amendmentToken = await createDraftFromCard(cardId, "amendment", amendmentData, versionPayload(version).locationId);
    const amendment = (await loadDraft(amendmentToken))!;
    await saveDraft(amendmentToken, amendment.revision, amendmentData, location.id);
    const amendmentState = await draftState(amendmentToken);
    assert.deepEqual(amendmentState.issues, []);
    await submitDraft(amendmentToken, { revision: amendmentState.draft.revision, dataHash: amendmentState.hash, declarationVersion: settings.declarationVersion, accepted: true });
    const v2 = (await currentVersion(cardId))!;
    const [grill2, grillgut] = await versionItems(v2.id);
    const carried = await plan(cardId);
    assert.deepEqual(carried.allocations.map((row) => [row.itemId, row.amount, row.budgetTitle, row.accountId]), [[grill2.id, 2900, "1400", account.id]]);
    assert.equal(carried.revision, revision + 1, "carry-over invalidates open drafts of the old items");
    revision = carried.revision;
    assert.ok((await db.select().from(s.cardActivity).where(eq(s.cardActivity.cardId, cardId))).some((row) => /an neue Fassung angepasst: 1 Position\(en\) übernommen, 1 entfallen/.test(row.detail ?? "")));
    await assert.rejects(writeBudgetPlan(admin, cardId, revision, [{ itemId: sausages.id, amount: "1", budgetTitle: "1300", accountId: account.id }], { explicitItems: true, confirmAccountChange: true }), /aktuellen Fassung/);
    revision = await writeBudgetPlan(admin, cardId, revision, [{ itemId: grill2.id, amount: "1", budgetTitle: "1400", accountId: account.id }, { itemId: grillgut.id, amount: "1", budgetTitle: "1300", accountId: account.id }], { explicitItems: true, confirmAccountChange: true });

    // Bescheid: Änderung eines Titels macht die Annahme veraltet.
    await fillApprovedAmounts(admin, cardId, false);
    await generateDecision(admin, cardId, "approved", false);
    assert.equal((await loadReview(admin, await cardRow(cardId)))!.decision!.stale, false);
    revision = await writeBudgetPlan(admin, cardId, revision, [{ itemId: grill2.id, amount: "1", budgetTitle: "1200", accountId: account.id }, { itemId: grillgut.id, amount: "1", budgetTitle: "1300", accountId: account.id }], { explicitItems: true, confirmAccountChange: true });
    assert.equal((await loadReview(admin, await cardRow(cardId)))!.decision!.stale, true);
    await generateDecision(admin, cardId, "approved", true);
    assert.equal((await loadReview(admin, await cardRow(cardId)))!.decision!.stale, false);

    // Nach der Sperre nur als begründeter Korrektureintrag; Positionsbezug bleibt erhalten.
    await db.update(s.cards).set({ statusId: status("Angenommen").id }).where(eq(s.cards.id, cardId));
    await lockApplicationCard(admin, cardId, status("Angenommen").id, { acknowledgeUnsigned: true });
    const correctedRows = [{ itemId: grill2.id, amount: "1", budgetTitle: "1200", accountId: account.id }, { itemId: grillgut.id, amount: "1", budgetTitle: "1400", accountId: account.id }];
    await assert.rejects(writeBudgetPlan(admin, cardId, revision, correctedRows, { explicitItems: true, confirmAccountChange: true }), CardFrozenError);
    await assert.rejects(writeBudgetPlan(admin, cardId, revision, correctedRows, { explicitItems: true, confirmAccountChange: true, correction: { reason: "Titel getauscht", confirmation: "bestätigen" } }), /BESTÄTIGEN/);
    revision = await writeBudgetPlan(admin, cardId, revision, correctedRows, { explicitItems: true, confirmAccountChange: true, correction: { reason: "Titel getauscht", confirmation: "BESTÄTIGEN" } });
    const [correction] = await db.select().from(s.cardBudgetPlanCorrections).where(eq(s.cardBudgetPlanCorrections.cardId, cardId));
    assert.equal(correction.afterAllocations.find((row) => row.itemId === grillgut.id)?.budgetTitle, "1400");
    assert.equal(correction.beforeAllocations.find((row) => row.itemId === grillgut.id)?.budgetTitle, "1300");
    view = (await portalPublicView(submitted.statusToken))!;
    assert.deepEqual(view.items.map((item) => item.budgetTitle), ["1200 — Veranstaltungen", "1400 — Material"]);
    assert.equal((await loadReview(admin, await cardRow(cardId)))!.decision!.stale, false, "locked decisions are final and never shown as outdated");

    // Manuelle Karten kennen keinen Positionsbezug.
    const [manual] = await db.insert(s.cards).values({ boardId, statusId: status("Eingegangen").id, title: "Manuell", applicant: "", token: randomUUID().replace(/-/g, "") }).returning();
    await assert.rejects(writeBudgetPlan(admin, manual.id, 0, [{ itemId: grill2.id, amount: "1", budgetTitle: "1200", accountId: account.id }], { explicitItems: true, confirmAccountChange: true }), /Antragsportal/);
    await writeBudgetPlan(admin, manual.id, 0, [{ amount: "10", budgetTitle: "1200", accountId: account.id }], { confirmAccountChange: true });
    assert.equal((await plan(manual.id)).allocations[0].itemId, undefined);
  } finally {
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, location.id));
  }
}));
