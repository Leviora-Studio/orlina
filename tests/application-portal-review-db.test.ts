// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Antragsportal: genehmigte Beträge, Antragsbescheid, Sperre, öffentliche Sicht,
// Prüffunktion, Pflichtspalten und Sitzungskopplung beim Rückzug.
// Nur gegen eine isolierte, migrierte Testdatenbank mit temporärem Upload-Verzeichnis.
import { test, after } from "node:test";
import { withFormModule } from "./helpers/form-module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { createBoardFromTemplate } from "../lib/boards";
import { generateSealCertificate, markSealCompromised, sealPdf } from "../lib/seal";
import { createDraft, loadDraft, saveDraft } from "../lib/application-portal/drafts";
import { draftState, submitDraft } from "../lib/application-portal/submission";
import { withdrawApplication } from "../lib/application-portal/withdrawal";
import { currentVersion, versionItems } from "../lib/application-portal/versions";
import { getApplicationSettings } from "../lib/application-portal/settings";
import { fillApprovedAmounts, generateDecision, loadReview, setApprovedAmount, isPortalApplicationPdf } from "../lib/application-portal/review";
import { portalPublicView } from "../lib/application-portal/public-view";
import { compromisedSealWarning, verifyDocument } from "../lib/application-portal/verify";
import { lockApplicationCard, LockGateError } from "../lib/card-lock";
import { submitPublicWorkflow } from "../lib/public-workflow";
import { applicationRoleIssues, loadRoleStatuses } from "../lib/application-board-roles";
import { absPath } from "../lib/attachments";
import { emptyDraft, type DraftData } from "../lib/application-portal/model";

after(() => pool.end());

async function rejectsDb(promise: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(promise, (error: unknown) => { const e = error as { message?: string; cause?: { message?: string } }; return pattern.test(`${e.message} ${e.cause?.message ?? ""}`); });
}

const data: DraftData = {
  ...emptyDraft(),
  applicant: { name: "Max Muster", email: "max@example.org" },
  event: { title: "Grillabend", date: "2027-06-01", place: "Campus", participants: 80, description: "Semesterauftakt." },
  items: [
    { id: "a", label: "Grill", amountCents: 2500, invoice: true, productName: "", productUrl: "https://shop.example.org/grill", offers: [], offerReason: "" },
    { id: "b", label: "Würstchen", amountCents: 6000, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" },
  ],
  invoiceChosen: true, receiptConfirmed: true,
  payee: { holder: "Max Muster", iban: "DE89370400440532013000", bank: "Testbank", reason: "Einkauf im Supermarkt" },
};

test("application portal review: approved amounts, decision, lock gate, public view, verification, roles and meeting coupling", { timeout: 240_000 }, () => withFormModule("finance", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [admin] = await db.insert(s.users).values({ username: `review-admin-${suffix}`, role: "admin" }).returning();
  const [reader] = await db.insert(s.users).values({ username: `review-reader-${suffix}`, role: "user" }).returning();
  const [template] = await db.insert(s.boardTemplates).values({ name: `Review ${suffix}` }).returning();
  await db.insert(s.boardTemplateStatuses).values([
    { templateId: template.id, name: "Eingegangen", position: 0, allowsAmendment: true },
    { templateId: template.id, name: "Angenommen", position: 1, isLockColumn: true, isReceiptTrigger: true },
    { templateId: template.id, name: "Abgelehnt", position: 2, isLockColumn: true, role: "rejected" },
    { templateId: template.id, name: "Quittungen", position: 3, role: "receipt_target" },
    { templateId: template.id, name: "Bezahlt", position: 4, role: "completed" },
    { templateId: template.id, name: "Verfallen", position: 5, role: "expired" },
    { templateId: template.id, name: "Zurückgezogen", position: 6, role: "withdrawn" },
  ]);
  const boardId = await createBoardFromTemplate(admin.id, `Review ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "student_card", "receipts"] });
  const statuses = await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, boardId));
  const status = (name: string) => statuses.find((row) => row.name === name)!;
  const [board] = await db.select().from(s.boards).where(eq(s.boards.id, boardId));
  assert.deepEqual(applicationRoleIssues(board, await loadRoleStatuses(boardId)), []);

  // Pflichtspalten: Rollen-Spalten lassen sich nicht löschen, fehlende Rollen werden gemeldet.
  await rejectsDb(db.delete(s.boardStatuses).where(eq(s.boardStatuses.id, status("Zurückgezogen").id)), /Pflichtrolle/);
  assert.ok(applicationRoleIssues({ ...board, withdrawnStatusId: null }, await loadRoleStatuses(boardId)).some((issue) => /Zurückgezogen/.test(issue)));
  assert.ok(applicationRoleIssues({ ...board }, (await loadRoleStatuses(boardId)).map((row) => row.id === status("Abgelehnt").id ? { ...row, isLockColumn: false } : row)).some((issue) => /Sperrspalte sein/.test(issue)));

  const [location] = await db.insert(s.locations).values({ name: `Review ${suffix}`, module: "finance", enabled: true, targetBoardId: boardId, targetStatusId: status("Eingegangen").id }).returning();
  try {
    const certificate = await generateSealCertificate(admin, "StuRa Review");
    const settings = await getApplicationSettings();
    const submit = async () => {
      const token = await createDraft(new File([Buffer.from("%PDF-1.4 card")], "ausweis.pdf", { type: "application/pdf" }));
      const draft = (await loadDraft(token))!;
      await saveDraft(token, draft.revision, data, location.id);
      const state = await draftState(token);
      return submitDraft(token, { revision: state.draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: true });
    };
    const submitted = await submit();
    const cardId = submitted.cardId;
    const version = (await currentVersion(cardId))!;
    const items = await versionItems(version.id);

    // Ohne Schreibzugriff weder Auskunft über PDF-/Bescheidstand noch Rendern eines Bescheids:
    // Beide Prüfungen stehen vor den Portal-Meldungen (sonst „Bescheid fehlt“ bzw. „Betrag fehlt“).
    await assert.rejects(lockApplicationCard(reader, cardId, status("Eingegangen").id), (error: unknown) => error instanceof Error && !(error instanceof LockGateError) && /Schreibzugriff/.test(error.message));
    await assert.rejects(generateDecision(reader, cardId, "approved", false), /Schreibzugriff/);
    assert.equal((await db.select().from(s.attachments).where(eq(s.attachments.cardId, cardId))).some((file) => file.kind === "decision"), false);

    // Rückzug über den Status-Link nur für Portal-Anträge, nicht für manuell angelegte Karten.
    const [manual] = await db.insert(s.cards).values({ boardId, statusId: status("Eingegangen").id, title: "Manuell", applicant: "", token: randomUUID().replace(/-/g, "") }).returning();
    await assert.rejects(withdrawApplication(manual.token, { reason: "", accepted: true }), /kein Rückzug/);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, manual.id)))[0].withdrawnAt, null);

    // Genehmigte Beträge: Leser dürfen nicht, „Alle übernehmen“ füllt nur leere Felder.
    await assert.rejects(setApprovedAmount(reader, cardId, items[0].id, 1000), /Schreibzugriff/);
    await setApprovedAmount(admin, cardId, items[1].id, 4000);
    await assert.rejects(generateDecision(admin, cardId, "approved", false), /genehmigten Betrag/);
    assert.equal((await fillApprovedAmounts(admin, cardId, false)).changed, 1);
    const current = await versionItems(version.id);
    assert.deepEqual(current.map((item) => item.approvedCents), [2500, 4000]);

    // Bescheid: Erzeugen, Ersetzen nur mit Bestätigung, veraltet nach Änderung.
    await generateDecision(admin, cardId, "approved", false);
    await assert.rejects(generateDecision(admin, cardId, "rejected", false), /bereits einen Bescheid/);
    await generateDecision(admin, cardId, "rejected", true);
    const decisions = await db.select().from(s.attachments).where(eq(s.attachments.cardId, cardId));
    assert.equal(decisions.filter((file) => file.kind === "decision").length, 1);
    assert.match(decisions.find((file) => file.kind === "decision")!.filename, /Antragsablehnung/);
    await generateDecision(admin, cardId, "approved", true);
    await setApprovedAmount(admin, cardId, items[1].id, 3500);
    let review = (await loadReview(admin, (await db.select().from(s.cards).where(eq(s.cards.id, cardId)))[0]))!;
    assert.equal(review.decision!.stale, true);

    // Sperre: veralteter Bescheid blockiert, unsignierter Bescheid braucht Bestätigung.
    await db.update(s.cards).set({ statusId: status("Angenommen").id }).where(eq(s.cards.id, cardId));
    await assert.rejects(lockApplicationCard(admin, cardId, status("Angenommen").id), /veraltet/);
    await generateDecision(admin, cardId, "approved", true);
    // Vor der Sperre ist der Bescheid nicht öffentlich, genehmigte Beträge ebenso nicht.
    let view = (await portalPublicView(submitted.statusToken))!;
    assert.equal(view.decision, null);
    assert.ok(view.items.every((item) => item.approvedCents == null));
    assert.match(view.payee!.iban, /^DE89 •••• •••• 3000$/);
    // ORL-R2-015: the move into the unconfirmed lock column is not public yet, so the public
    // status (still an amendment column) keeps amending possible; a new version would make the
    // decision stale before any lock.
    assert.equal(view.canAmend, true, "an unconfirmed lock column does not reveal the internal move");
    assert.equal(view.canWithdraw, true);
    await assert.rejects(lockApplicationCard(admin, cardId, status("Angenommen").id), /nicht signiert/);
    // Signieren (wie im Viewer, inkrementell) beseitigt die Rückfrage.
    const decisionFile = (await db.select().from(s.attachments).where(eq(s.attachments.cardId, cardId))).find((file) => file.kind === "decision")!;
    const signed = await sealPdf(await readFile(absPath(decisionFile.path)), certificate, "Test");
    assert.ok(signed.length > 0);
    await lockApplicationCard(admin, cardId, status("Angenommen").id, { acknowledgeUnsigned: true });
    const [locked] = await db.select().from(s.cards).where(eq(s.cards.id, cardId));
    assert.ok(locked.lockedAt);
    await rejectsDb(db.update(s.applicationItems).set({ approvedCents: 1 }).where(eq(s.applicationItems.id, items[0].id)), /gesperrt/);
    view = (await portalPublicView(submitted.statusToken))!;
    assert.ok(view.decision && view.decision.kind === "approved");
    assert.deepEqual(view.items.map((item) => item.approvedCents), [2500, 3500]);
    assert.equal(view.canAmend, false, "Angenommen is no amendment column once confirmed");
    assert.equal(view.canWithdraw, false);
    await assert.rejects(withdrawApplication(submitted.statusToken, { reason: "", accepted: true }), /entschieden/);

    // Quittungs-Gate bei gesperrten Karten: Einreichen bewegt nur aus einer Quellspalte.
    await db.update(s.cards).set({ statusId: status("Abgelehnt").id }).where(eq(s.cards.id, cardId));
    assert.equal((await submitPublicWorkflow(cardId, "receipt")).target, null);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, cardId)))[0].statusId, status("Abgelehnt").id, "a rejected application stays rejected");
    await db.update(s.cards).set({ statusId: status("Angenommen").id }).where(eq(s.cards.id, cardId));
    assert.equal((await submitPublicWorkflow(cardId, "receipt")).target, status("Quittungen").id);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, cardId)))[0].statusId, status("Quittungen").id);

    // Prüffunktion: echtes Antrags-PDF, verändertes PDF, Bescheid, unbekannte Datei.
    const pdfFile = (await db.select().from(s.attachments).where(eq(s.attachments.cardId, cardId))).find((file) => file.kind === "finance_request")!;
    assert.equal(await isPortalApplicationPdf(pdfFile.id), true);
    const pdfBytes = await readFile(absPath(pdfFile.path));
    const valid = await verifyDocument(pdfBytes);
    assert.equal(valid.status, "application");
    // Ein später als kompromittiert markiertes Siegel bleibt prüfbar, wird aber gekennzeichnet.
    const sealId = (await db.select().from(s.applicationVersions).where(eq(s.applicationVersions.cardId, cardId)))[0].sealCertificateId;
    if (sealId != null) {
      assert.equal(valid.status === "application" && valid.sealCompromisedAt, null, "not compromised yet");
      await markSealCompromised(admin, sealId);
      const flagged = await verifyDocument(pdfBytes);
      assert.ok(flagged.status === "application" && flagged.sealCompromisedAt, "verification reports the compromised seal");
      assert.match(compromisedSealWarning(flagged.status === "application" ? flagged.sealCompromisedAt : null) ?? "", /kompromittiert/);
      const flaggedReview = (await loadReview(admin, (await db.select().from(s.cards).where(eq(s.cards.id, cardId)))[0]))!;
      assert.ok(flaggedReview.versions.some((entry) => entry.seal?.compromisedAt), "card versions show the compromised seal");
      await generateSealCertificate(admin, "StuRa Review Ersatz");
    }
    const modified = await verifyDocument(Buffer.concat([pdfBytes, Buffer.from("\n% appended\n")]));
    assert.equal(modified.status, "modified");
    const decisionBytes = await readFile(absPath((await db.select().from(s.attachments).where(eq(s.attachments.cardId, cardId))).find((file) => file.kind === "decision")!.path));
    assert.equal((await verifyDocument(decisionBytes)).status, "decision");
    assert.equal((await verifyDocument(Buffer.from("%PDF-1.4 something else"))).status, "unknown");
    review = (await loadReview(admin, locked))!;
    // Parallele Testdateien aktivieren eigene Zertifikate; entscheidend ist das vorhandene Siegel.
    assert.match(review.versions[0].seal?.fingerprint ?? "", /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

    // Rückzug setzt den Finanz-TOP einer offenen Sitzung auf „Zurückgezogen“, abgeschlossene bleiben.
    const second = await submit();
    const [area] = await db.insert(s.meetingAreas).values({ name: `Area ${suffix}`, ownerId: admin.id }).returning();
    const [open, closed] = await db.insert(s.meetings).values([{ areaId: area.id, ownerId: admin.id, title: "Offen", state: "planning" }, { areaId: area.id, ownerId: admin.id, title: "Zu", state: "planning" }]).returning();
    const [openRoot, closedRoot] = await db.insert(s.meetingTopics).values([{ meetingId: open.id, title: "Finanzanträge", isFinanceTopic: true, state: "scheduled" }, { meetingId: closed.id, title: "Finanzanträge", isFinanceTopic: true, state: "scheduled" }]).returning();
    const [openTopic, closedTopic] = await db.insert(s.meetingTopics).values([{ meetingId: open.id, parentId: openRoot.id, title: "Antrag", isFinanceItem: true, financeCardId: second.cardId, state: "scheduled" }, { meetingId: closed.id, parentId: closedRoot.id, title: "Antrag", isFinanceItem: true, financeCardId: second.cardId, state: "scheduled" }]).returning();
    await db.update(s.meetings).set({ state: "closed" }).where(eq(s.meetings.id, closed.id));
    await withdrawApplication(second.statusToken, { reason: "Fällt aus", accepted: true });
    const [openAfter] = await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, openTopic.id));
    const [closedAfter] = await db.select().from(s.meetingTopics).where(eq(s.meetingTopics.id, closedTopic.id));
    assert.equal(openAfter.state, "withdrawn");
    assert.equal(closedAfter.state, "scheduled");
    const secondView = (await portalPublicView(second.statusToken))!;
    assert.ok(secondView.withdrawn);
    assert.equal(secondView.canAmend, false);
  } finally {
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, location.id));
  }
}));
