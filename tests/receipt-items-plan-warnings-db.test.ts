// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Quittungen je Antragsgegenstand (Migration 0135) und Hinweise auf Überplanung/Überbuchung
// vor dem Speichern einer Einplanung. Nur gegen eine isolierte, migrierte Testdatenbank
// mit temporärem Upload-Verzeichnis.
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
import { receiptItemMap, replaceReceiptItemsTx } from "../lib/application-portal/receipt-items";
import { insertPublicAttachment } from "../lib/public-workflow";
import { budgetPlanWarnings } from "../lib/budget-plan-warnings";
import { writeBudgetPlan } from "../lib/card-budget-plan-db";
import { berlinYear } from "../lib/finance-accounts";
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
    { id: "c", label: "Brötchen", amountCents: 1500, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" },
  ],
  invoiceChosen: true, receiptConfirmed: true,
  payee: { holder: "Erika Muster", iban: "DE89370400440532013000", bank: "Testbank", reason: "Einkauf im Supermarkt" },
};

test("receipt items and over-planning warnings", { timeout: 240_000 }, () => withFormModule("finance", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const year = berlinYear();
  const [admin] = await db.insert(s.users).values({ username: `rw-admin-${suffix}`, role: "admin" }).returning();
  const [writer] = await db.insert(s.users).values({ username: `rw-writer-${suffix}`, role: "user" }).returning();
  const [reader] = await db.insert(s.users).values({ username: `rw-reader-${suffix}`, role: "user" }).returning();
  const [account] = await db.insert(s.accounts).values({ name: `Konto ${suffix}` }).returning();
  const [finance] = await db.insert(s.financeBoards).values({ name: `Konto ${suffix} ${year}`, ownerId: admin.id, accountId: account.id, year, legacySources: false }).returning();
  await db.insert(s.financePlanItems).values([
    { financeBoardId: finance.id, haushaltstitel: "1200", title: "Veranstaltungen", plannedAmount: 5000 },
    { financeBoardId: finance.id, haushaltstitel: "1300", title: "Verpflegung", plannedAmount: 5000 },
    { financeBoardId: finance.id, haushaltstitel: "1400", title: "Material", plannedAmount: 100000 },
    // Restbetrag 99.000 €: frei verfügbar 1.000 € (Brötchen 15 € passen), Restbetrag 99.990 € nicht.
    { financeBoardId: finance.id, haushaltstitel: "1500", title: "Rücklage", plannedAmount: 100000, yearEndReserve: 99990 },
  ]);
  const [template] = await db.insert(s.boardTemplates).values({ name: `RW ${suffix}` }).returning();
  await db.insert(s.boardTemplateStatuses).values([
    { templateId: template.id, name: "Eingegangen", position: 0, allowsAmendment: true },
    { templateId: template.id, name: "Quittung offen", position: 1, isReceiptTrigger: true, allowsAmendment: true },
    { templateId: template.id, name: "Angenommen", position: 2, isLockColumn: true },
    { templateId: template.id, name: "Abgelehnt", position: 3, isLockColumn: true, role: "rejected" },
    { templateId: template.id, name: "Quittungen", position: 4, role: "receipt_target" },
    { templateId: template.id, name: "Bezahlt", position: 5, role: "completed" },
    { templateId: template.id, name: "Verfallen", position: 6, role: "expired" },
    { templateId: template.id, name: "Zurückgezogen", position: 7, role: "withdrawn" },
  ]);
  const boardId = await createBoardFromTemplate(admin.id, `RW ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "student_card", "receipts"] });
  const statuses = await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, boardId));
  const status = (name: string) => statuses.find((row) => row.name === name)!;
  await db.insert(s.boardAccess).values([{ boardId, userId: writer.id, accessLevel: "write" }, { boardId, userId: reader.id, accessLevel: "read" }]);
  const [location] = await db.insert(s.locations).values({ name: `RW ${suffix}`, module: "finance", enabled: true, targetBoardId: boardId, targetStatusId: status("Eingegangen").id }).returning();
  const settings = await getApplicationSettings();
  const submit = async () => {
    const token = await createDraft(new File([Buffer.from("%PDF-1.4 card")], "ausweis.pdf", { type: "application/pdf" }));
    const draft = (await loadDraft(token))!;
    await saveDraft(token, draft.revision, data, location.id);
    const state = await draftState(token);
    return submitDraft(token, { revision: state.draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: true });
  };
  try {
    const other = await submit();
    const otherItems = await versionItems((await currentVersion(other.cardId))!.id);
    // Ein anderer Antrag plant bereits 40 € auf 1200 ein (Grill 25 € + Brötchen 15 €).
    await writeBudgetPlan(admin, other.cardId, 0, [
      { itemId: otherItems[0].id, amount: "1", budgetTitle: "1200", accountId: account.id },
      { itemId: otherItems[2].id, amount: "1", budgetTitle: "1200", accountId: account.id },
    ], { explicitItems: true, confirmAccountChange: true });

    const submitted = await submit();
    const cardId = submitted.cardId;
    const version = (await currentVersion(cardId))!;
    const [grill, sausages, rolls] = await versionItems(version.id);
    const rows = [
      { itemId: grill.id, amount: "1", budgetTitle: "1200", accountId: account.id },
      { itemId: sausages.id, amount: "1", budgetTitle: "1300", accountId: account.id },
      { itemId: rolls.id, amount: "1", budgetTitle: "1400", accountId: account.id },
    ];

    // Restbetrag zum Jahresende: Ansatz eingehalten, aber nur 10 € frei verfügbar.
    const reserveRows = [{ itemId: rolls.id, amount: "1", budgetTitle: "1500", accountId: account.id }];
    const reserve = await budgetPlanWarnings(admin, cardId, reserveRows, { explicitItems: true });
    assert.deepEqual(reserve.map((w) => [w.level, w.budgetTitle, w.reserve, w.liveAfter]), [["reserve", "1500", 99990, 1500]]);
    assert.equal((await budgetPlanWarnings(writer, cardId, reserveRows, { explicitItems: true }))[0].reserve, null, "no amounts without finance access");

    // 1200: Live 40 € + 25 € > 50 € (Überplanung), gebucht 0 € + 25 € ≤ 50 €.
    // 1300: schon diese Einplanung allein (60 €) übersteigt 50 € (Überbuchung). 1400: ausreichend.
    const warnings = await budgetPlanWarnings(admin, cardId, rows, { explicitItems: true });
    assert.deepEqual(warnings.map((w) => [w.level, w.budgetTitle]), [["overbooked", "1300"], ["overplanned", "1200"]]);
    const t1200 = warnings.find((w) => w.budgetTitle === "1200")!;
    assert.deepEqual([t1200.planned, t1200.liveAfter, t1200.bookedAfter, t1200.titleName], [5000, 6500, 2500, "Veranstaltungen"]);

    // Board-Schreibende ohne Finanzfreigabe erhalten Hinweise ohne Beträge; Lesende keine Prüfung.
    const anonymous = await budgetPlanWarnings(writer, cardId, rows, { explicitItems: true });
    assert.equal(anonymous.length, 2);
    assert.ok(anonymous.every((w) => w.planned == null && w.liveAfter == null && w.bookedAfter == null));
    assert.deepEqual(await budgetPlanWarnings(reader, cardId, rows, { explicitItems: true }), []);

    // Nach dem Speichern wächst nichts mehr: dieselbe Einplanung löst keine Hinweise aus.
    const revision = await writeBudgetPlan(admin, cardId, 0, rows, { explicitItems: true, confirmAccountChange: true });
    assert.deepEqual(await budgetPlanWarnings(admin, cardId, rows, { explicitItems: true }), []);
    // Ungültige Eingaben liefern keine Hinweise (das Speichern meldet den Fehler).
    assert.deepEqual(await budgetPlanWarnings(admin, cardId, [{ amount: "x", budgetTitle: "" }]), []);
    assert.ok(revision > 0);

    // Quittungen: Zuordnung Pflicht bei Portal-Anträgen, nur Positionen dieser Karte.
    await db.update(s.cards).set({ statusId: status("Quittung offen").id, publicStatusId: status("Quittung offen").id }).where(eq(s.cards.id, cardId));
    const saved = (name: string) => ({ filename: name, relPath: `cards/${cardId}/${randomUUID()}.pdf`, mime: "application/pdf", size: 10, sha256: "0".repeat(64) });
    await assert.rejects(insertPublicAttachment(cardId, "receipt", saved("bon.pdf"), []), /zu welchem Antragsgegenstand/);
    await assert.rejects(insertPublicAttachment(cardId, "receipt", saved("bon.pdf"), [otherItems[1].id]), /aktuellen Fassung/);
    const name = await insertPublicAttachment(cardId, "receipt", saved("bon.pdf"), [sausages.id, rolls.id]);
    assert.match(name, /Q1\.pdf \(zu Position 2: Würstchen, Position 3: Brötchen\)$/);
    const general = await insertPublicAttachment(cardId, "general", saved("info.pdf"), [sausages.id]);
    assert.doesNotMatch(general, /\(zu /, "only receipts carry item assignments");
    let links = await receiptItemMap(cardId);
    assert.equal(links.size, 1);
    const [receiptId] = [...links.keys()];
    assert.deepEqual(links.get(receiptId)!.sort(), [sausages.id, rolls.id].sort());

    // Neue Fassung: Zuordnung wandert auf die entsprechende Position.
    const amendmentData = draftFromVersion(version, await versionItems(version.id));
    amendmentData.items = amendmentData.items.map((item) => item.label === "Würstchen" ? { ...item, amountCents: 6500 } : item);
    const amendmentToken = await createDraftFromCard(cardId, "amendment", amendmentData, versionPayload(version).locationId);
    const amendment = (await loadDraft(amendmentToken))!;
    await saveDraft(amendmentToken, amendment.revision, amendmentData, location.id);
    const amendmentState = await draftState(amendmentToken);
    await submitDraft(amendmentToken, { revision: amendmentState.draft.revision, dataHash: amendmentState.hash, declarationVersion: settings.declarationVersion, accepted: true });
    const newItems = await versionItems((await currentVersion(cardId))!.id);
    links = await receiptItemMap(cardId);
    const wurst = newItems.find((item) => item.label === "Würstchen")!, rolls2 = newItems.find((item) => item.label === "Brötchen")!;
    assert.deepEqual(links.get(receiptId)!.sort(), [wurst.id, rolls2.id].sort());
    // Positionen der alten Fassung sind nicht mehr wählbar.
    await assert.rejects(db.transaction((tx) => replaceReceiptItemsTx(tx, cardId, receiptId, [sausages.id], false)), /aktuellen Fassung/);
    // Interne Änderung, auch auf gesperrten Karten; Datenbank lehnt fremde Positionen ab.
    // (Sperre ist unumkehrbar, daher am Ende.)
    await db.update(s.cards).set({ lockedAt: new Date(), lockedBy: admin.id }).where(eq(s.cards.id, cardId));
    await db.transaction((tx) => replaceReceiptItemsTx(tx, cardId, receiptId, [wurst.id, rolls2.id], false));
    assert.deepEqual((await receiptItemMap(cardId)).get(receiptId)!.sort(), [wurst.id, rolls2.id].sort());
    await rejectsDb(db.insert(s.attachmentItems).values({ attachmentId: receiptId, itemId: otherItems[1].id, cardId }), /selben Karte/);

  } finally {
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, location.id));
  }
}));
