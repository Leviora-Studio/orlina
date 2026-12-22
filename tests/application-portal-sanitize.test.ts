// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDraft, normalizeDraft, sanitizeDraftForSubmission, stepIssues } from "../lib/application-portal/model";
import { applicationHtml, type ApplicationPdfData } from "../lib/application-portal/pdf";
import { reportErrorMessage } from "../lib/reports/errors";

test("portal submissions get the shared input sanitation for single-line and free text", () => {
  const draft = emptyDraft();
  draft.applicant = { name: "  Max\tMuster​ ", email: " max@example.org " };
  draft.event = { title: "Grill\nabend\u0007", date: "2026-05-01", place: "FB\t5", participants: 20, description: "Zeile 1\r\nZeile 2\u0001" };
  draft.items = [{ id: "p1", label: "Kohle\n", amountCents: 1000, invoice: false, productName: "", productUrl: "", offers: [], offerReason: "" }];
  draft.payee = { holder: "Max\nMuster", iban: "DE02120300000000202051", bank: "Bank\t", reason: "Barkauf\tvor Ort" };
  const clean = sanitizeDraftForSubmission(draft);
  assert.equal(clean.applicant.name, "Max Muster");
  assert.equal(clean.applicant.email, "max@example.org");
  assert.equal(clean.event.title, "Grill abend");
  assert.equal(clean.event.place, "FB 5");
  assert.equal(clean.event.description, "Zeile 1\nZeile 2");
  assert.equal(clean.items[0].label, "Kohle");
  assert.equal(clean.payee.holder, "Max Muster");
  assert.equal(clean.payee.reason, "Barkauf vor Ort");
  assert.equal(clean.event.participants, 20);
  assert.equal(clean.items[0].amountCents, 1000);
});

test("report routes forward functional messages but never database or file errors", () => {
  assert.equal(reportErrorMessage(new Error("Kein Zugriff auf die Finanzübersicht."), "Export nicht verfügbar.", "test"), "Kein Zugriff auf die Finanzübersicht.");
  const dbError = Object.assign(new Error('Failed query: select * from cards where token = $1\nparams: secret'), { cause: new Error("boom") });
  assert.equal(reportErrorMessage(dbError, "Export nicht verfügbar.", "test"), "Export nicht verfügbar.");
  const fileError = Object.assign(new Error("ENOENT: no such file or directory, open '/app/uploads/cards/1/x.pdf'"), { code: "ENOENT" });
  assert.equal(reportErrorMessage(fileError, "Export nicht verfügbar.", "test"), "Export nicht verfügbar.");
  assert.equal(reportErrorMessage("text", "Export nicht verfügbar.", "test"), "Export nicht verfügbar.");
});

test("draft normalization drops lone surrogates that PostgreSQL jsonb would reject", () => {
  const emoji = "😀";
  const title = `${"x".repeat(199)}${emoji}`; // Kürzen auf 200 Zeichen halbiert das Emoji
  const data = normalizeDraft({ event: { title, description: `a\uD83Db\uDE00c` }, applicant: { name: `Max ${emoji}` } });
  assert.equal(data.event.title, "x".repeat(199));
  assert.equal(data.event.description, "abc");
  assert.equal(data.applicant.name, `Max ${emoji}`, "valid pairs stay");
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(data)));
});

test("event date and participant count are optional but validated when given", () => {
  const context = { hasStudentCard: true, locationValid: true, thresholdCents: 3000 };
  const issues = (event: { date?: string; participants?: number | null }) => {
    const draft = emptyDraft();
    draft.event = { ...draft.event, title: "Musikanlage", place: "Campus", description: "Anschaffung", ...event };
    return stepIssues(draft, context).event;
  };
  assert.deepEqual(issues({}), []);
  assert.deepEqual(issues({ date: "2027-03-12", participants: 40 }), []);
  assert.equal(issues({ date: "2027-02-31" }).length, 1);
  assert.equal(issues({ participants: 0 }).length, 1);
});

test("application PDF omits empty event date and participant count", () => {
  const data = (date: string, participants: number | null): ApplicationPdfData => ({
    preview: true, number: null, version: 1, submittedAt: null, locationName: "Campus", applicant: { name: "Erika", email: "e@example.org" },
    event: { title: "Musikanlage", date, place: "Campus", participants, description: "Anschaffung" }, items: [], payee: null,
    declaration: [], declarationVersion: 1, studentCard: null, sealFingerprint: null, verifyUrl: "https://example.org", supersedes: null,
    branding: { organization: "", logoPng: null },
  });
  const empty = applicationHtml(data("", null)), full = applicationHtml(data("2027-03-12", 40));
  assert.ok(empty.includes("<h2>Antragsgegenstand</h2>"));
  assert.ok(!/Datum der Veranstaltung|Teilnehmerzahl/.test(empty));
  assert.ok(full.includes("12.03.2027") && full.includes("Erwartete Teilnehmerzahl"));
});
