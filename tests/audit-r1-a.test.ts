// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Security audit round 1 (ORL-030): stored card attachment names only carry an
// extension matching the verified type, and uploads must start with matching bytes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalUploadName, receiptFileName, slotFileName, uploadContentError, validateUploadContent } from "../lib/attachments";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

test("upload content must match the declared type", async () => {
  assert.equal(uploadContentError(Buffer.from("%PDF-1.7\n"), "application/pdf"), null);
  assert.equal(uploadContentError(Buffer.from("\n\n%PDF-1.4 leading whitespace"), "application/pdf"), null);
  assert.match(uploadContentError(Buffer.from("<html><script>alert(1)</script>"), "application/pdf")!, /passt nicht/);
  assert.match(uploadContentError(Buffer.from("%PDF-1.7"), "image/png")!, /passt nicht/);
  assert.equal(uploadContentError(PNG, "image/png"), null);
  assert.equal(uploadContentError(JPEG, "image/jpeg"), null);
  assert.match(uploadContentError(PNG, "image/jpeg")!, /passt nicht/);
  assert.match(uploadContentError(new Uint8Array(), "application/pdf")!, /passt nicht/);
  const html = new File(["<svg onload=alert(1)>"], "ausweis.png", { type: "image/png" });
  assert.match((await validateUploadContent(html, ["image/png"]))!, /passt nicht/);
  assert.equal(await validateUploadContent(new File(["%PDF-1.4 ok"], "a.pdf", { type: "application/pdf" }), ["application/pdf"]), null);
});

test("stored names never keep an active-content extension", () => {
  assert.equal(canonicalUploadName("bericht.html", "application/pdf"), "bericht.html.pdf");
  assert.equal(canonicalUploadName("setup.exe", "image/png"), "setup.exe.png");
  assert.equal(canonicalUploadName("Scan.JPG", "image/jpeg"), "Scan.JPG");
  assert.equal(canonicalUploadName("Antrag.pdf", "application/pdf"), "Antrag.pdf");
  assert.equal(slotFileName("finance_request", "angriff.html", "A-1", "application/pdf"), "A-1_Finanzantrag.pdf");
  assert.equal(slotFileName("student_card", "foto.jpeg", null, "image/jpeg"), "Studierendenausweis.jpeg");
  assert.equal(slotFileName("student_card", "foto.svg", null, "image/png"), "Studierendenausweis.png");
  // Without a verified type only harmless original extensions survive.
  assert.equal(slotFileName("annex_a", "x.bat", "A-2"), "A-2_AnlageA");
  assert.equal(receiptFileName("A-3", 2, "beleg.html", "application/pdf"), "A-3_Q2.pdf");
  assert.equal(receiptFileName(null, 1, "beleg.pdf"), "Q1.pdf");
});
