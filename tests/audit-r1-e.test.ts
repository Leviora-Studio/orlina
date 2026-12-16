// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Sicherheitsaudit Runde 1 (ORL-009, ORL-010, ORL-037): Linkprüfung und Eingangsbereinigung
// des Antragsassistenten sowie formulargebundene Zeitfallen-Tokens. Ohne Datenbank.
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockingIssues, emptyDraft, safeHttpUrl, sanitizeDraftForSubmission, stepIssues, type DraftData } from "../lib/application-portal/model";
import { formGuardFor, formTimingVerdict } from "../lib/antispam";

const context = { hasStudentCard: true, locationValid: true, thresholdCents: 3000 };

function draft(overrides: Partial<DraftData> = {}): DraftData {
  return {
    ...emptyDraft(),
    applicant: { name: "Erika Muster", email: "erika@example.org" },
    event: { title: "Spieleabend", date: "2027-03-12", place: "Mensa", participants: 40, description: "Brettspiele." },
    items: [{ id: "a", label: "Brettspiel", amountCents: 4200, invoice: true, productName: "", productUrl: "https://shop.example.org/catan", offers: [{ url: "https://a.example.org/catan", priceCents: 4500 }, { url: "https://b.example.org/catan", priceCents: 4400 }], offerReason: "" }],
    invoiceChosen: true, receiptConfirmed: true,
    ...overrides,
  };
}

test("ORL-009: only credential-free http(s) links are link targets", () => {
  assert.equal(safeHttpUrl("https://shop.example.org/a?b=1"), "https://shop.example.org/a?b=1");
  for (const bad of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "https://user:pw@example.org/", "vbscript:x", "", null, "nicht-url"])
    assert.equal(safeHttpUrl(bad), null, String(bad));
  const above = draft({ items: [{ ...draft().items[0], offers: [{ url: "javascript:alert(1)", priceCents: 4500 }, { url: "https://b.example.org/x", priceCents: 4400 }] }] });
  assert.ok(stepIssues(above, context).annex_a.some((issue) => /Vergleichsangebote/.test(issue)));
});

test("ORL-010: the email check uses the shared schema", () => {
  for (const email of ["erika@example", "erika@@example.org", "a b@example.org", "erika@example.org\nBcc: x@example.org"])
    assert.ok(stepIssues(draft({ applicant: { name: "Erika", email } }), context).person.some((issue) => /E-Mail/.test(issue)), email);
  assert.deepEqual(stepIssues(draft(), context).person, []);
});

test("ORL-010: sanitized submission data is validated again", () => {
  const zw = "​‌﻿";
  const invisible = draft({ event: { ...draft().event, place: zw, description: `${zw}⁠` }, items: [{ ...draft().items[0], label: zw }] });
  assert.deepEqual(blockingIssues(invisible, context), [], "the raw draft looks complete (zero-width characters survive trim)");
  const sanitized = blockingIssues(sanitizeDraftForSubmission(invisible), context).map((issue) => issue.message).join(" ");
  assert.match(sanitized, /Ort/);
  assert.match(sanitized, /beschreibe/);
  assert.match(sanitized, /Antragsgegenstand/);

  const item = draft().items[0];
  const sameLinks = draft({ items: [{ ...item, offers: [{ url: "https://shop.example.org/cat​an", priceCents: 4500 }, { url: "https://shop.example.org/catan‌", priceCents: 4400 }] }] });
  assert.deepEqual(blockingIssues(sameLinks, context), [], "invisible characters make the raw links look different");
  assert.ok(blockingIssues(sanitizeDraftForSubmission(sameLinks), context).some((issue) => /verschiedene Links/.test(issue.message)));
  const caseAndHost = draft({ items: [{ ...item, offers: [{ url: "HTTPS://SHOP.EXAMPLE.ORG/catan", priceCents: 4500 }, { url: "https://b.example.org/x", priceCents: 4400 }] }] });
  assert.ok(blockingIssues(caseAndHost, context).some((issue) => /verschiedene Links/.test(issue.message)), "URLs are compared in normalized form");
});

test("ORL-037: form guard tokens are bound to their form", () => {
  const client = "client-a";
  const issued = 1_000_000_000_000, later = issued + 10_000;
  const guard = formGuardFor("feedback", client, issued);
  assert.equal(formTimingVerdict("feedback", guard.ts, guard.sig, client, later), "ok");
  for (const other of ["application", "inventory-request", "application-draft", "document-verify"] as const)
    assert.equal(formTimingVerdict(other, guard.ts, guard.sig, client, later), "invalid", other);
  assert.equal(formTimingVerdict("feedback", guard.ts, guard.sig, "client-b", later), "invalid");
  assert.equal(formTimingVerdict("feedback", guard.ts, guard.sig, client, issued + 1000), "too_fast");
  assert.equal(formTimingVerdict("feedback", guard.ts, guard.sig, client, issued + 7 * 60 * 60 * 1000), "invalid");
});
