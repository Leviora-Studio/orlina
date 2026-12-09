// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
import test from "node:test";
import assert from "node:assert/strict";
import { emptyDraft, normalizeDraft, sanitizeDraftForSubmission } from "../lib/application-portal/model";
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
