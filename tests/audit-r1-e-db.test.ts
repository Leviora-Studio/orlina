// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Sicherheitsaudit Runde 1 (ORL-009, ORL-010, ORL-024, ORL-034, ORL-035) im Antragsportal.
// Nur gegen eine isolierte, migrierte Testdatenbank mit temporärem Upload-Verzeichnis.
import "dotenv/config";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, readdir } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { withFormModule } from "./helpers/form-module";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { createBoardFromTemplate } from "../lib/boards";
import { absPath } from "../lib/attachments";
import { createDraft, createDraftFromCard, loadDraft, replaceDraftStudentCard, saveDraft, validDraftLocation } from "../lib/application-portal/drafts";
import { amendmentGateTx, draftState, submitDraft } from "../lib/application-portal/submission";
import { withdrawApplication } from "../lib/application-portal/withdrawal";
import { currentVersion, draftFromVersion, versionItems } from "../lib/application-portal/versions";
import { getApplicationSettings } from "../lib/application-portal/settings";
import { submitPublicApplication } from "../lib/public-application-submission";
import { emptyDraft, type DraftData } from "../lib/application-portal/model";

after(() => pool.end());

const card = () => new File([Buffer.from("%PDF-1.4 synthetic student card")], "ausweis.pdf", { type: "application/pdf" });

function draftData(overrides: Partial<DraftData> = {}): DraftData {
  return {
    ...emptyDraft(),
    applicant: { name: "Erika Muster", email: "erika@example.org" },
    event: { title: "Spieleabend", date: "2027-03-12", place: "Mensa", participants: 40, description: "Ein Abend mit Brettspielen." },
    items: [{ id: "a", label: "Brettspiel", amountCents: 2500, invoice: true, productName: "", productUrl: "https://shop.example.org/catan", offers: [], offerReason: "" }],
    invoiceChosen: true, receiptConfirmed: true,
    ...overrides,
  };
}

async function portalBoard(admin: s.User, suffix: string, name: string) {
  const [template] = await db.insert(s.boardTemplates).values({ name: `Audit E ${name} ${suffix}` }).returning();
  await db.insert(s.boardTemplateStatuses).values([
    { templateId: template.id, name: "Eingegangen", position: 0, allowsAmendment: true },
    { templateId: template.id, name: "Angenommen", position: 1, isLockColumn: true, isReceiptTrigger: true },
    { templateId: template.id, name: "Abgelehnt", position: 2, isLockColumn: true, role: "rejected" },
    { templateId: template.id, name: "Quittungen", position: 3, role: "receipt_target" },
    { templateId: template.id, name: "Bezahlt", position: 4, role: "completed" },
    { templateId: template.id, name: "Verfallen", position: 5, role: "expired" },
    { templateId: template.id, name: "Zurückgezogen", position: 6, role: "withdrawn" },
  ]);
  const boardId = await createBoardFromTemplate(admin.id, `Audit E ${name} ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "annex_a", "annex_b", "student_card", "receipts"] });
  const inbox = (await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, boardId))).find((row) => row.name === "Eingegangen")!;
  const [location] = await db.insert(s.locations).values({ name: `Audit E ${name} ${suffix}`, module: "finance", enabled: true, targetBoardId: boardId, targetStatusId: inbox.id, offerThresholdCents: 3000 }).returning();
  return { boardId, location };
}

async function submit(token: string) {
  const state = await draftState(token);
  const settings = await getApplicationSettings();
  return submitDraft(token, { revision: state.draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: true });
}

async function newDraft(data: DraftData, locationId: number) {
  const token = await createDraft(card());
  await saveDraft(token, (await loadDraft(token))!.revision, data, locationId);
  return token;
}

test("audit round 1 (fork E): application portal hardening", { timeout: 240_000 }, () => withFormModule("finance", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [admin] = await db.insert(s.users).values({ username: `audit-e-${suffix}`, role: "admin" }).returning();
  const a = await portalBoard(admin, suffix, "A");
  const b = await portalBoard(admin, suffix, "B");
  const [disabled] = await db.insert(s.locations).values({ name: `Audit E aus ${suffix}`, module: "finance", enabled: false, targetBoardId: a.boardId, targetStatusId: a.location.targetStatusId, receiptBrandingEnabled: true, receiptOrganization: "Geheimes Gremium" }).returning();
  try {
    // ORL-035: nur derzeit wählbare Standorte werden gespeichert (kein FK-/Existenzorakel).
    const probe = await createDraft(card());
    let probeDraft = (await loadDraft(probe))!;
    await saveDraft(probe, probeDraft.revision, draftData(), disabled.id);
    probeDraft = (await loadDraft(probe))!;
    assert.equal(probeDraft.locationId, null, "a disabled location is not stored");
    assert.equal(await validDraftLocation({ ...probeDraft, locationId: disabled.id }), null, "no branding for a disabled location");
    await saveDraft(probe, probeDraft.revision, draftData(), 2_000_000_000);
    probeDraft = (await loadDraft(probe))!;
    assert.equal(probeDraft.locationId, null, "a nonexistent location is not stored and raises no FK error");
    await saveDraft(probe, probeDraft.revision, draftData(), a.location.id);
    probeDraft = (await loadDraft(probe))!;
    assert.equal(probeDraft.locationId, a.location.id);
    assert.equal((await validDraftLocation(probeDraft))?.id, a.location.id);
    // Deaktivierte und aktive Finanzstandorte sind über die alte Upload-Einreichung nicht unterscheidbar
    // von nicht vorhandenen, außer dem Hinweis auf das Portal bei öffentlich angebotenen Standorten.
    const legacy = (locationId: number) => submitPublicApplication({ locationId, title: "Test", applicant: "Erika", email: "erika@example.org", files: {} }, { activityDetail: "test" });
    const [off, missing, active] = [await legacy(disabled.id), await legacy(2_000_000_000), await legacy(a.location.id)];
    assert.ok(!off.ok && !missing.ok && !active.ok);
    assert.equal((off as { message: string }).message, (missing as { message: string }).message);
    assert.match((active as { message: string }).message, /Antragsportal/);

    // ORL-024: parallele Ausweis-Uploads hinterlassen keine verwaisten Dateien.
    const draftsDir = absPath("drafts");
    const before = new Set(await readdir(draftsDir));
    await Promise.allSettled(Array.from({ length: 6 }, (_, index) => replaceDraftStudentCard(probe, new File([Buffer.from(`%PDF-1.4 card ${index}`)], `ausweis-${index}.pdf`, { type: "application/pdf" }))));
    const finalPath = (await loadDraft(probe))!.studentCardPath!;
    await access(absPath(finalPath));
    const added = (await readdir(draftsDir)).filter((name) => !before.has(name));
    assert.deepEqual(added, [finalPath.split("/")[1]], "only the current student card directory is new");
    assert.ok(!(await readdir(draftsDir)).includes(probeDraft.studentCardPath!.split("/")[1]), "the replaced file is removed");

    // ORL-010: nur aus unsichtbaren Zeichen bestehende Pflichtangaben werden nicht eingereicht.
    const zw = draftData({ event: { ...draftData().event, place: "​‌" } });
    const invisible = await newDraft(zw, a.location.id);
    assert.deepEqual((await draftState(invisible)).issues, []);
    await assert.rejects(submit(invisible), /unsichtbarer Zeichen/);
    assert.ok(await loadDraft(invisible), "the draft remains");

    // ORL-009: unterhalb der Schwelle liegengebliebene (ungeprüfte) Vergleichsangebote werden nicht übernommen.
    const hidden = await newDraft(draftData({ items: [{ ...draftData().items[0], offers: [{ url: "javascript:alert(1)", priceCents: 100 }, { url: "data:text/html,x", priceCents: 200 }], offerReason: "versteckt" }] }), a.location.id);
    const submitted = await submit(hidden);
    const [stored] = await versionItems((await currentVersion(submitted.cardId))!.id);
    assert.deepEqual(stored.offers, []);
    assert.equal(stored.offerReason, null);
    assert.equal(stored.productUrl, "https://shop.example.org/catan");

    // ORL-034: Rückzug, Neu stellen und Änderung prüfen die Jahressperre des alten Boards.
    const version = (await currentVersion(submitted.cardId))!;
    const replacement = await createDraftFromCard(submitted.cardId, "replacement", draftFromVersion(version, await versionItems(version.id)), b.location.id);
    assert.equal((await loadDraft(replacement))!.studentCardPath, null, "replacement draft must not clone source student_card across boards");
    await saveDraft(replacement, (await loadDraft(replacement))!.revision, draftData(), b.location.id);
    await replaceDraftStudentCard(replacement, new File([Buffer.from("%PDF-1.4 replacement-b")], "ersatz.pdf", { type: "application/pdf" }));
    await db.update(s.boards).set({ closedAt: new Date() }).where(eq(s.boards.id, a.boardId));
    const cardsOnB = async () => (await db.select({ id: s.cards.id }).from(s.cards).where(eq(s.cards.boardId, b.boardId))).length;
    const countBefore = await cardsOnB();
    await assert.rejects(submit(replacement), /Haushaltsjahr abgeschlossen/);
    assert.equal(await cardsOnB(), countBefore, "no replacement card is created");
    const [old] = await db.select().from(s.cards).where(eq(s.cards.id, submitted.cardId));
    assert.equal(old.withdrawnAt, null, "the old application is not withdrawn");
    await assert.rejects(withdrawApplication(old.token, { reason: "", accepted: true }), /Haushaltsjahr abgeschlossen/);
    const [closedBoard] = await db.select().from(s.boards).where(eq(s.boards.id, a.boardId));
    const gate = await amendmentGateTx(db, old, closedBoard);
    assert.ok(!gate.allowed && /Haushaltsjahr/.test(gate.reason));
  } finally {
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, a.location.id));
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, b.location.id));
  }
}));
