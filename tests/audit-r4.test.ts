// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Regression tests for security audit round 4 (pure logic, no database).
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";

// Issuer mit Pfad und abweichendem internem Host (vor dem ersten Lesen der Umgebung setzen;
// alle Module mit Umgebungszugriff werden deshalb erst in den Tests dynamisch geladen).
process.env.OIDC_ISSUER = "https://sso.example.org/sso";
process.env.OIDC_INTERNAL_ISSUER = "http://limen";

const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

async function wordTemplate({ rels = "", body = "" }: { rels?: string; body?: string }) {
  const { unzipOffice, zip } = await import("../lib/zip");
  const { wordTemplateFixture } = await import("./word-template-fixture");
  const files = unzipOffice(wordTemplateFixture()).map((file) => {
    let text = file.data.toString("utf8");
    if (file.name === "word/_rels/document.xml.rels") text = text.replace("</Relationships>", rels + "</Relationships>");
    else if (file.name === "word/document.xml") text = text.replace("</w:body>", body + "</w:body>");
    else return file;
    return { ...file, data: Buffer.from(text) };
  });
  return zip(files);
}
/** Meldung der Sicherheitsprüfung (nicht bloß ungültiges XML). */
const ACTIVE = /aktive Inhalte|Makros, ActiveX, Add-ins/;
const run = (inner: string) => `<w:p><w:r>${inner}</w:r></w:p>`;

test("ORL-001: numeric character references cannot hide external relationships or field markers", async () => {
  const { inspectWordTemplate } = await import("../lib/meetings/word-template");
  // Baseline: the unmodified fixture and a passive DATE field stay allowed.
  await assert.doesNotReject(async () => inspectWordTemplate(await wordTemplate({})));
  const passive = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>DATE</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  await assert.doesNotReject(async () => inspectWordTemplate(await wordTemplate({ body: passive })));
  // TargetMode="External" spelled with a character reference (image loaded from the internet).
  const encodedRel = `<Relationship Id="img9" Type="${R}/image" Target="&#104;ttps://attacker.example/a.png" TargetMode="&#69;xternal"/>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ rels: encodedRel })), ACTIVE);
  // Encoded relationship type for an embedded object.
  const encodedOle = `<Relationship Id="ole9" Type="${R}/&#111;leObject" Target="embeddings/x.bin"/>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ rels: encodedOle })), ACTIVE);
  // A field whose begin/end markers are encoded must still be recognized as INCLUDETEXT.
  const encodedField = `<w:p><w:r><w:fldChar w:fldCharType="&#98;egin"/></w:r><w:r><w:instrText>INCLUDETEXT "https://attacker.example/x.docx"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="&#101;nd"/></w:r></w:p>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ body: encodedField })), ACTIVE);
});

test("ORL-001: tracked deletions, embedded web video, web add-ins and nested hyperlink fields are rejected", async () => {
  const { inspectWordTemplate } = await import("../lib/meetings/word-template");
  // An instruction inside a deletion reappears when the deletion is rejected.
  const deleted = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:del w:id="1" w:author="x"><w:r><w:instrText>INCLUDETEXT "https://attacker.example/x.docx"</w:instrText></w:r></w:del><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ body: deleted })), ACTIVE);
  const moved = deleted.replace(/w:del /, "w:moveFrom ").replace("</w:del>", "</w:moveFrom>");
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ body: moved })), ACTIVE);
  // Online video with embedded HTML.
  const video = run(`<w:drawing><wp15:webVideoPr xmlns:wp15="http://schemas.microsoft.com/office/word/2012/wordprocessingDrawing" embeddedHtml="&lt;iframe src=&quot;https://attacker.example&quot;&gt;&lt;/iframe&gt;"/></w:drawing>`);
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ body: video })), ACTIVE);
  // Office web add-in task panes.
  const addIn = `<Relationship Id="we9" Type="http://schemas.microsoft.com/office/2011/relationships/webextensiontaskpanes" Target="webextensions/taskpanes.xml"/>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ rels: addIn })), ACTIVE);
  // A simple field inside the unseparated instruction of a HYPERLINK field builds its target.
  const nested = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>HYPERLINK "https://ok.example/</w:instrText></w:r><w:fldSimple w:instr="DATE"/><w:r><w:instrText>"</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Link</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
  await assert.rejects(async () => inspectWordTemplate(await wordTemplate({ body: nested })), ACTIVE);
  // The same hyperlink with a constant target remains allowed.
  const plain = nested.replace(`<w:fldSimple w:instr="DATE"/>`, "");
  await assert.doesNotReject(async () => inspectWordTemplate(await wordTemplate({ body: plain })));
});

test("ORL-002: certificates with oversized RSA keys are rejected before any signing", { timeout: 120_000 }, async () => {
  const { inspectP12Isolated, CertError } = await import("../lib/cert");
  const big = generateKeyPairSync("rsa", { modulusLength: 4160 });
  const bigKey = forge.pki.privateKeyFromPem(big.privateKey.export({ type: "pkcs1", format: "pem" }).toString());
  // The certificate itself is signed with a small key; the check concerns the private key in the file.
  const signer = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(big.publicKey.export({ type: "pkcs1", format: "pem" }).toString());
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  cert.setSubject([{ name: "commonName", value: "Big Key" }]);
  cert.setIssuer([{ name: "commonName", value: "Big Key" }]);
  cert.sign(signer.privateKey, forge.md.sha256.create());
  const p12 = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(bigKey, [cert], "pass", { algorithm: "3des", count: 2048 })).getBytes(), "binary");
  await assert.rejects(inspectP12Isolated(p12, "pass"), (error: unknown) => error instanceof CertError && /zu groß/.test(error.message));
});

test("ORL-003: issuer rewriting only happens at a path boundary", async () => {
  const { toInternal } = await import("../lib/oidc");
  assert.equal(toInternal("https://sso.example.org/sso/protocol/openid-connect/token"), "http://limen/protocol/openid-connect/token");
  assert.equal(toInternal("https://sso.example.org/sso"), "http://limen");
  assert.equal(toInternal("https://sso.example.org/sso?x=1"), "http://limen?x=1");
  // Suffixes that would change host or port stay untouched (and fail the origin check).
  assert.equal(toInternal("https://sso.example.org/sso-db/avatar.png"), "https://sso.example.org/sso-db/avatar.png");
  assert.equal(toInternal("https://sso.example.org/sso.attacker.example/a.png"), "https://sso.example.org/sso.attacker.example/a.png");
});

test("ORL-004: SMTP connections use one validated, pinned address", async () => {
  const { resolveSmtpTarget } = await import("../lib/url-guard");
  const resolver = (addresses: string[]) => async () => addresses.map((address) => ({ address }));
  assert.deepEqual(await resolveSmtpTarget("smtp.example.org", "starttls", resolver(["93.184.216.34", "10.0.0.1"])), { address: "93.184.216.34" });
  assert.ok("error" in await resolveSmtpTarget("smtp.example.org", "tls", resolver(["169.254.169.254"])));
  assert.ok("error" in await resolveSmtpTarget("relay", "none", resolver(["10.0.0.5", "93.184.216.34"])));
  assert.deepEqual(await resolveSmtpTarget("relay", "none", resolver(["10.0.0.5"])), { address: "10.0.0.5" });
  assert.ok("error" in await resolveSmtpTarget("missing.invalid", "tls", resolver([])));
});

test("ORL-015: an OIDC state is accepted only once", async () => {
  const { consumeOidcState } = await import("../lib/auth/session");
  const state = `state-${Math.random()}`;
  assert.equal(consumeOidcState(state), true);
  assert.equal(consumeOidcState(state), false);
  assert.equal(consumeOidcState(`${state}-other`), true);
});

test("ORL-018: body reads can be bounded in time", async () => {
  const { readLimitedBody } = await import("../lib/public-api");
  // A stream that never ends (slow client) is aborted after the deadline.
  const stalled = new Request("http://localhost/", { method: "POST", body: new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1])); } }), duplex: "half" } as RequestInit);
  const started = Date.now();
  assert.deepEqual(await readLimitedBody(stalled, 1024, 100), { ok: false, reason: "unreadable" });
  assert.ok(Date.now() - started < 5_000);
  const complete = await readLimitedBody(new Request("http://localhost/", { method: "POST", body: "hello" }), 1024, 1_000);
  assert.ok(complete.ok && Buffer.from(complete.body).toString() === "hello");
});

test("ORL-021: cards without a confirmed public status never offer a resubmission", async () => {
  const { publicGates } = await import("../lib/public-workflow");
  const noResubmit = { resubmitStatusId: null, receiptToStatusId: null };
  assert.equal(publicGates(false, false, null, noResubmit, false).canResubmit, false);
  assert.equal(publicGates(false, false, 7, { resubmitStatusId: 7, receiptToStatusId: null }, false).canResubmit, true);
  assert.equal(publicGates(false, false, null, { resubmitStatusId: 7, receiptToStatusId: null }, false).canResubmit, false);
});

test("ORL-025: seal verification only considers %%EOF boundaries as prefix lengths", async () => {
  const { eofBoundaries } = await import("../lib/application-portal/verify");
  const original = Buffer.from("%PDF-1.7\n...\n%%EOF\n");
  const modified = Buffer.concat([original, Buffer.from("1 0 obj\n...\n%%EOF")]);
  assert.ok(eofBoundaries(modified).includes(original.length));
  // The complete file is never its own "prefix"; arbitrary lengths are not candidates.
  assert.ok(!eofBoundaries(modified).includes(modified.length));
  assert.deepEqual(eofBoundaries(Buffer.from("%PDF-1.7 no marker")), []);
  // The candidate list stays bounded even for files full of markers.
  assert.ok(eofBoundaries(Buffer.from("%%EOF\n".repeat(10_000))).length <= 3 * 256);
});

test("ORL-030: the API activity feed omits portal item and davon labels", async () => {
  const { apiBudgetPlanDetail } = await import("../lib/card-field-projection");
  const detail = "Haushaltstitel-Einplanung aktualisiert\nBegründung: Test\nVorher:\nKeine Einplanung\nNachher:\n1. 100,00 € · Konto Standort A · HT 1200 (davon Getränke) · Position 1: Bier für den Grillabend\n2. 50,00 € · Konto Standort A · HT 1300 · Position einer früheren Fassung";
  const projected = apiBudgetPlanDetail(detail)!;
  assert.match(projected, /1\. 100,00 € · Konto Standort A · HT 1200$/m);
  assert.match(projected, /2\. 50,00 € · Konto Standort A · HT 1300$/m);
  assert.doesNotMatch(projected, /Bier|Getränke|Position/);
  assert.match(projected, /Begründung: Test/);
});
