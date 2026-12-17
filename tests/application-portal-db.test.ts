// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Antragsportal (docs/ANTRAGSPORTAL_PLAN.md): Entwurf → Einreichung → gesiegeltes PDF,
// Unveränderlichkeit, Änderungsfassung, Neu stellen und Rückzug. Nur gegen eine
// isolierte, migrierte Testdatenbank mit temporärem Upload-Verzeichnis.
import { test, after } from "node:test";
import { withFormModule } from "./helpers/form-module";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { db, pool } from "../lib/db";
import * as s from "../lib/db/schema";
import { createBoardFromTemplate } from "../lib/boards";
import { generateSealCertificate } from "../lib/seal";
import { createDraft, createDraftFromCard, loadDraft, purgeExpiredDrafts, replaceDraftStudentCard, saveDraft } from "../lib/application-portal/drafts";
import { amendmentGateTx, draftState, previewDraftPdf, submitDraft } from "../lib/application-portal/submission";
import { withdrawApplication } from "../lib/application-portal/withdrawal";
import { currentVersion, draftFromVersion, versionItems, versionPayload } from "../lib/application-portal/versions";
import { getApplicationSettings } from "../lib/application-portal/settings";
import { isPortalCard } from "../lib/application-portal/locked-fields";
import { updateCardViaApi } from "../lib/api-cards";
import { absPath } from "../lib/attachments";
import { emptyDraft, type DraftData } from "../lib/application-portal/model";

after(() => pool.end());

async function rejectsDb(promise: Promise<unknown>, pattern: RegExp) {
  await assert.rejects(promise, (error: unknown) => { const e = error as { message?: string; cause?: { message?: string } }; return pattern.test(`${e.message} ${e.cause?.message ?? ""}`); });
}

function draftData(overrides: Partial<DraftData> = {}): DraftData {
  return {
    ...emptyDraft(),
    applicant: { name: "Erika Muster", email: "erika@example.org" },
    event: { title: "Spieleabend", date: "2027-03-12", place: "Mensa", participants: 40, description: "Ein Abend mit Brettspielen." },
    items: [
      { id: "a", label: "Brettspiel", amountCents: 4200, invoice: true, productName: "Catan", productUrl: "https://shop.example.org/catan", offers: [{ url: "https://a.example.org/catan", priceCents: 4500 }, { url: "https://b.example.org/catan", priceCents: 4400 }], offerReason: "" },
      { id: "b", label: "Snacks", amountCents: 5000, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" },
    ],
    invoiceChosen: true, receiptConfirmed: true,
    payee: { holder: "Erika Muster", iban: "DE89370400440532013000", bank: "Testbank", reason: "Einkauf im stationären Handel" },
    ...overrides,
  };
}

test("application portal: draft, sealed submission, immutability, amendment, replacement and withdrawal", { timeout: 240_000 }, () => withFormModule("finance", async () => {
  assert.match(new URL(process.env.DATABASE_URL!).pathname, /^\/orlina_workflows_test_/);
  const suffix = randomUUID();
  const [admin] = await db.insert(s.users).values({ username: `portal-admin-${suffix}`, role: "admin" }).returning();
  const [template] = await db.insert(s.boardTemplates).values({ name: `Portal ${suffix}` }).returning();
  await db.insert(s.boardTemplateStatuses).values([
    { templateId: template.id, name: "Eingegangen", position: 0, allowsAmendment: true },
    { templateId: template.id, name: "Geplant", position: 1 },
    { templateId: template.id, name: "Angenommen", position: 2, isLockColumn: true, isReceiptTrigger: true },
    { templateId: template.id, name: "Abgelehnt", position: 3, isLockColumn: true, role: "rejected" },
    { templateId: template.id, name: "Quittungen", position: 4, role: "receipt_target" },
    { templateId: template.id, name: "Bezahlt", position: 5, role: "completed" },
    { templateId: template.id, name: "Verfallen", position: 6, role: "expired" },
    { templateId: template.id, name: "Zurückgezogen", position: 7, role: "withdrawn" },
  ]);
  const boardId = await createBoardFromTemplate(admin.id, `Portalboard ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "annex_a", "annex_b", "student_card", "receipts"] });
  const statuses = await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, boardId));
  const status = (name: string) => statuses.find((row) => row.name === name)!;
  const [board] = await db.select().from(s.boards).where(eq(s.boards.id, boardId));
  assert.equal(board.withdrawnStatusId, status("Zurückgezogen").id, "template roles are copied");
  const [location] = await db.insert(s.locations).values({ name: `Portal ${suffix}`, module: "finance", enabled: true, targetBoardId: boardId, targetStatusId: status("Eingegangen").id, offerThresholdCents: 3000 }).returning();
  try {
    const certificate = await generateSealCertificate(admin, "StuRa Testhausen");
    const settings = await getApplicationSettings();

    // Entwurf entsteht nur mit Ausweis; Speichern prüft die Revision.
    const token = await createDraft(new File([Buffer.from("%PDF-1.4 synthetic student card")], "ausweis.pdf", { type: "application/pdf" }));
    let draft = (await loadDraft(token))!;
    assert.ok(draft.studentCardPath && draft.studentCardSha256);
    const incomplete = await draftState(token);
    assert.ok(incomplete.issues.length > 0, "an empty draft is incomplete");
    const saved = await saveDraft(token, draft.revision, draftData({ items: [{ ...draftData().items[0], offers: [] }, draftData().items[1]] }), location.id);
    assert.ok((await draftState(token)).issues.some((issue) => /Vergleichsangebote/.test(issue.message)), "offers are required from the location threshold on");
    await assert.rejects(saveDraft(token, draft.revision, draftData(), location.id), /anderen Fenster/);
    await saveDraft(token, saved.revision, draftData(), location.id);
    const state = await draftState(token);
    assert.deepEqual(state.issues, []);
    const preview = Buffer.from(await previewDraftPdf(token));
    assert.equal(preview.subarray(0, 4).toString(), "%PDF");

    // Einreichung: veralteter Stand und fehlende Bestätigung werden abgewiesen.
    draft = (await loadDraft(token))!;
    await assert.rejects(submitDraft(token, { revision: draft.revision, dataHash: "x", declarationVersion: settings.declarationVersion, accepted: true }), /geändert/);
    await assert.rejects(submitDraft(token, { revision: draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: false }), /bestätige/);
    const submitted = await submitDraft(token, { revision: draft.revision, dataHash: state.hash, declarationVersion: settings.declarationVersion, accepted: true });
    assert.equal(await loadDraft(token), null, "the draft is removed after submission");
    const [card] = await db.select().from(s.cards).where(eq(s.cards.id, submitted.cardId));
    assert.equal(card.token, submitted.statusToken);
    assert.equal(card.title, "Spieleabend");
    assert.equal(card.requestedAmount, 9200);
    assert.equal(card.eventDate, "2027-03-12");
    // Antragsangaben sind auf Portal-Karten intern gesperrt; Arbeitsfelder bleiben änderbar.
    assert.equal(await isPortalCard(card.id), true);
    for (const patch of [{ title: "Umbenannt" }, { applicant: "Jemand anderes" }, { requestedAmountCents: 1 }]) {
      const denied = await updateCardViaApi(admin, board, card, patch);
      assert.ok(!denied.ok && denied.status === 409 && /eingereichten Antrag/.test(denied.error), JSON.stringify(patch));
    }
    const allowed = await updateCardViaApi(admin, board, card, { notes: "Intern geprüft" });
    assert.ok(allowed.ok);
    const [unchanged] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    assert.deepEqual([unchanged.title, unchanged.applicant, unchanged.requestedAmount, unchanged.notes], [card.title, card.applicant, card.requestedAmount, "Intern geprüft"]);
    const version = (await currentVersion(card.id))!;
    assert.equal(version.version, 1);
    assert.equal(version.pdfState, "ready");
    // Parallele Testdateien wechseln das aktive Zertifikat; gesiegelt wird mit dem jeweils aktiven.
    assert.ok(certificate.id > 0);
    const items = await versionItems(version.id);
    assert.deepEqual(items.map((item) => [item.annex, item.label, item.requestedCents]), [["A", "Brettspiel", 4200], ["B", "Snacks", 5000]]);
    const files = await db.select().from(s.attachments).where(eq(s.attachments.cardId, card.id));
    const pdf = files.find((file) => file.kind === "finance_request")!;
    assert.ok(pdf && files.some((file) => file.kind === "student_card"));
    const bytes = await readFile(absPath(pdf.path));
    assert.equal(bytes.length, version.pdfLength);
    const python = process.env.ORLINA_SIGNATURE_VALIDATOR_PYTHON;
    if (python && version.sealCertificateId != null) {
      const out = `${absPath(pdf.path)}.check.pdf`; await writeFile(out, bytes);
      const checked = spawnSync(python, [resolve("tests/helpers/pdf-signature-validation.py"), out, "1"], { encoding: "utf8", timeout: 30000 });
      assert.equal(checked.status, 0, checked.stderr || checked.stdout);
    }

    // Unveränderlich, auch für direkte Schreibversuche; nur genehmigte Beträge sind änderbar.
    await rejectsDb(db.update(s.applicationItems).set({ label: "Anders" }).where(eq(s.applicationItems.id, items[0].id)), /unveränderlich/);
    await rejectsDb(db.update(s.attachments).set({ filename: "x.pdf" }).where(eq(s.attachments.id, pdf.id)), /unveränderlich/);
    await rejectsDb(db.delete(s.attachments).where(eq(s.attachments.id, pdf.id)), /unveränderlich/);
    await rejectsDb(db.update(s.applicationVersions).set({ payload: {} }).where(eq(s.applicationVersions.id, version.id)), /unveränderlich/);
    await db.update(s.applicationItems).set({ approvedCents: 3000 }).where(eq(s.applicationItems.id, items[1].id));

    // Änderungsfassung in einer Änderungsspalte.
    const amendmentToken = await createDraftFromCard(card.id, "amendment", draftFromVersion(version, items), versionPayload(version).locationId);
    let amendment = (await loadDraft(amendmentToken))!;
    const changed = draftData({ items: [draftData().items[0], { ...draftData().items[1], amountCents: 3500 }], receiptConfirmed: true });
    // Eine neue Fassung bleibt beim Gremium: Standorte anderer Boards sind nicht wählbar.
    const otherBoardId = await createBoardFromTemplate(admin.id, `Fremdes Gremium ${suffix}`, null, template.id, { attachmentFields: ["finance_request", "annex_a", "annex_b", "student_card", "receipts"] });
    const otherInbox = (await db.select().from(s.boardStatuses).where(eq(s.boardStatuses.boardId, otherBoardId))).find((row) => row.name === "Eingegangen")!;
    const [otherLocation] = await db.insert(s.locations).values({ name: `Fremd ${suffix}`, module: "finance", enabled: true, targetBoardId: otherBoardId, targetStatusId: otherInbox.id }).returning();
    try {
      await saveDraft(amendmentToken, amendment.revision, changed, otherLocation.id);
      const foreign = await draftState(amendmentToken);
      assert.equal(foreign.location, null);
      assert.ok(!foreign.locations.some((row) => row.id === otherLocation.id));
      assert.ok(foreign.issues.length > 0, "a foreign location blocks the amendment");
      amendment = (await loadDraft(amendmentToken))!;
    } finally {
      await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, otherLocation.id));
    }
    await saveDraft(amendmentToken, amendment.revision, changed, location.id);
    amendment = (await loadDraft(amendmentToken))!;
    const amendmentState = await draftState(amendmentToken);
    await submitDraft(amendmentToken, { revision: amendment.revision, dataHash: amendmentState.hash, declarationVersion: settings.declarationVersion, accepted: true });
    const v2 = (await currentVersion(card.id))!;
    assert.equal(v2.version, 2);
    const [amendedCard] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    assert.equal(amendedCard.requestedAmount, 7700);
    assert.ok(amendedCard.amendedAt);
    const [oldPdf] = await db.select().from(s.attachments).where(eq(s.attachments.id, pdf.id));
    assert.equal(oldPdf.kind, "previous_version", "the old PDF stays as previous version");
    assert.equal((await versionItems(v2.id)).every((item) => item.approvedCents == null), true, "approved amounts start empty for a new version");

    // Außerhalb der Änderungsspalten keine Änderung mehr.
    await db.update(s.cards).set({ statusId: status("Geplant").id }).where(eq(s.cards.id, card.id));
    const [plannedCard] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    const gate = await amendmentGateTx(db, plannedCard, board);
    assert.equal(gate.allowed, false);

    // Zurückziehen und neu stellen: Rückzug erst mit der Einreichung des neuen Antrags.
    // Ersatzentwürfe übernehmen nie den gespeicherten Studierendenausweis (kein Board-Übergang fremder Ausweise).
    const replacementToken = await createDraftFromCard(card.id, "replacement", draftFromVersion(v2, await versionItems(v2.id)), location.id);
    let replacement = (await loadDraft(replacementToken))!;
    assert.equal(replacement.studentCardPath, null);
    assert.equal(replacement.studentCardSha256, null);
    assert.equal((await db.select().from(s.cards).where(eq(s.cards.id, card.id)))[0].withdrawnAt, null);
    await saveDraft(replacementToken, replacement.revision, draftData(), location.id);
    await replaceDraftStudentCard(replacementToken, new File([Buffer.from("%PDF-1.4 replacement-card")], "ersatz-ausweis.pdf", { type: "application/pdf" }));
    replacement = (await loadDraft(replacementToken))!;
    const replacementState = await draftState(replacementToken);
    const replaced = await submitDraft(replacementToken, { revision: replacement.revision, dataHash: replacementState.hash, declarationVersion: settings.declarationVersion, accepted: true });
    assert.notEqual(replaced.cardId, card.id);
    const [withdrawn] = await db.select().from(s.cards).where(eq(s.cards.id, card.id));
    assert.ok(withdrawn.withdrawnAt);
    assert.equal(withdrawn.withdrawalSource, "replacement");
    assert.match(withdrawn.withdrawalReason ?? "", /^Ersetzt durch (Antrag \S+|einen neuen Antrag)$/);
    assert.doesNotMatch(withdrawn.withdrawalReason ?? "", new RegExp(`#${replaced.cardId}\\b`), "never the internal card id");
    assert.equal((await db.select().from(s.applicationReplacements).where(and(eq(s.applicationReplacements.oldCardId, card.id), eq(s.applicationReplacements.newCardId, replaced.cardId)))).length, 1);

    // Rückzug über den Status-Link; gesperrte Karten können nicht zurückgezogen werden.
    await withdrawApplication(replaced.statusToken, { reason: "Termin entfällt", accepted: true });
    await assert.rejects(withdrawApplication(replaced.statusToken, { reason: "", accepted: true }), /bereits zurückgezogen/);
    const third = await createDraft(new File([Buffer.from("%PDF-1.4 card")], "ausweis.pdf", { type: "application/pdf" }));
    const thirdDraft = (await loadDraft(third))!;
    await saveDraft(third, thirdDraft.revision, draftData(), location.id);
    const thirdState = await draftState(third);
    const lockedApp = await submitDraft(third, { revision: thirdState.draft.revision, dataHash: thirdState.hash, declarationVersion: settings.declarationVersion, accepted: true });
    await db.update(s.cards).set({ statusId: status("Angenommen").id }).where(eq(s.cards.id, lockedApp.cardId));
    await db.update(s.cards).set({ lockedAt: new Date() }).where(eq(s.cards.id, lockedApp.cardId));
    await assert.rejects(withdrawApplication(lockedApp.statusToken, { reason: "", accepted: true }), /entschieden/);

    // Abgelaufene Entwürfe werden endgültig gelöscht.
    const stale = await createDraft(new File([Buffer.from("%PDF-1.4 stale")], "a.pdf", { type: "application/pdf" }));
    await db.execute(sql`update application_drafts set expires_at = now() - interval '1 minute' where token_hash = ${(await import("../lib/application-portal/drafts")).hashDraftToken(stale)}`);
    assert.ok(await purgeExpiredDrafts() >= 1);
    assert.equal(await loadDraft(stale), null);
  } finally {
    await db.update(s.locations).set({ enabled: false }).where(eq(s.locations.id, location.id));
  }
}));
