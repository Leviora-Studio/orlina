// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Leviora Studio
// Regression tests for security audit round 3 (pure logic, no database).
import "dotenv/config";
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";
import { inspectWordTemplate } from "../lib/meetings/word-template";
import { unzipOffice, zip, zipAsync } from "../lib/zip";
import { csvCell } from "../lib/csv";
import { registrationSchema, validRedirect } from "../lib/mcp-oauth";
import { reportErrorMessage } from "../lib/reports/errors";
import { createSlotLimiter } from "../lib/concurrency";
import { isLinkLocalAddress, smtpTargetError } from "../lib/url-guard";
import { inspectP12Isolated } from "../lib/cert";
import { wordTemplateFixture } from "./word-template-fixture";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const HEADER_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml";

/** Fixture with additional parts, document relationships and content-type entries. */
function template({ parts = {}, rels = "", types = "", body = "" }: { parts?: Record<string, string | Buffer>; rels?: string; types?: string; body?: string }) {
  const files = unzipOffice(wordTemplateFixture()).map((file) => {
    let text = file.data.toString("utf8");
    if (file.name === "word/_rels/document.xml.rels") text = text.replace("</Relationships>", rels + "</Relationships>");
    else if (file.name === "[Content_Types].xml") text = text.replace("</Types>", types + "</Types>");
    else if (file.name === "word/document.xml") text = text.replace("</w:body>", body + "</w:body>");
    else return file;
    return { ...file, data: Buffer.from(text) };
  });
  for (const [name, data] of Object.entries(parts)) files.push({ name, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
  return zip(files);
}
const activeHeader = `<w:hdr xmlns:w="${W}"><w:p><w:fldSimple w:instr='INCLUDETEXT "https://attacker.example/x.docx"'/></w:p></w:hdr>`;
const headerRel = (target: string) => `<Relationship Id="hdr9" Type="${R}/header" Target="${target}"/>`;

test("ORL-SEC-002: auxiliary parts cannot dodge the XML check by extension, media-type parameters or leading whitespace", () => {
  assert.doesNotThrow(() => inspectWordTemplate(wordTemplateFixture()));
  // Same active header three ways: unusual extension, parameterized media type, 64+ bytes of leading whitespace.
  const padded = " ".repeat(80) + activeHeader;
  for (const [name, data, type] of [
    ["word/header9.dat", activeHeader, `<Override PartName="/word/header9.dat" ContentType="${HEADER_TYPE}"/>`],
    ["word/header9.xml", activeHeader, `<Override PartName="/word/header9.xml" ContentType="${HEADER_TYPE}; charset=utf-8"/>`],
    ["word/header9.dat", padded, `<Override PartName="/word/header9.dat" ContentType="application/octet-stream"/>`],
    ["word/header9.dat", "\n\t".repeat(40) + activeHeader, ""],
  ] as const) {
    assert.throws(() => inspectWordTemplate(template({ parts: { [name]: data }, rels: headerRel(name.slice(5)), types: type })), Error, `${name} ${type}`);
  }
  // Duplicate Override entries for one part: the second must not decide the check.
  assert.throws(() => inspectWordTemplate(template({
    parts: { "word/header9.xml": activeHeader }, rels: headerRel("header9.xml"),
    types: `<Override PartName="/word/header9.xml" ContentType="image/png"/><Override PartName="/WORD/header9.xml" ContentType="${HEADER_TYPE}"/>`,
  })), Error);
  // Unknown binary data is rejected; embedded raster images remain allowed.
  assert.throws(() => inspectWordTemplate(template({ parts: { "word/media/blob.bin": Buffer.from([0x00, 0x01, 0x02, 0xff]) }, types: `<Default Extension="bin" ContentType="application/octet-stream"/>` })), Error);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  assert.doesNotThrow(() => inspectWordTemplate(template({ parts: { "word/media/image1.png": png }, types: `<Default Extension="png" ContentType="image/png"/>` })));
});

test("ORL-SEC-003: Word parts placed under customXml/ are still validated as Word content", () => {
  // A header stored under customXml/ and referenced as header is not custom data.
  assert.throws(() => inspectWordTemplate(template({ parts: { "customXml/header1.xml": activeHeader }, rels: headerRel("../customXml/header1.xml"), types: `<Override PartName="/customXml/header1.xml" ContentType="${HEADER_TYPE}"/>` })), Error);
  // Even a genuine custom XML item may not carry Word/VML active content.
  const vml = `<data xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata src="https://attacker.example/a.png"/></data>`;
  assert.throws(() => inspectWordTemplate(template({ parts: { "customXml/item2.xml": vml } })), Error);
  const altChunk = `<data xmlns:w="${W}"><w:altChunk/></data>`;
  assert.throws(() => inspectWordTemplate(template({ parts: { "customXml/item2.xml": altChunk } })), Error);
  // Plain custom data with its own vocabulary stays allowed when referenced as customXml,
  // while unreferenced XML under customXml/ is still checked as regular OOXML.
  assert.doesNotThrow(() => inspectWordTemplate(template({
    parts: { "customXml/item2.xml": "<data><object>plain</object></data>" },
    rels: `<Relationship Id="cx2" Type="${R}/customXml" Target="../customXml/item2.xml"/>`,
  })));
  assert.throws(() => inspectWordTemplate(template({ parts: { "customXml/item2.xml": "<data><object>plain</object></data>" } })), Error);
});

test("ORL-SEC-010: VML o:relid cannot bind an external hyperlink relationship", () => {
  const rel = `<Relationship Id="ext1" Type="${R}/hyperlink" Target="https://attacker.example/pixel.png" TargetMode="External"/>`;
  const image = `<w:p><w:r><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:imagedata xmlns:o="urn:schemas-microsoft-com:office:office" o:relid="ext1"/></v:shape></w:pict></w:r></w:p>`;
  assert.throws(() => inspectWordTemplate(template({ rels: rel, body: image })), /externe Ressourcen/);
  // The same relationship used by a real hyperlink remains allowed.
  const link = `<w:p><w:hyperlink xmlns:r="${R}" r:id="ext1"><w:r><w:t>Link</w:t></w:r></w:hyperlink></w:p>`;
  assert.doesNotThrow(() => inspectWordTemplate(template({ rels: rel, body: link })));
});

test("ORL-SEC-032: CSV cells neutralize pipe, line-break and whitespace-prefixed formulas", () => {
  for (const value of ["|cmd", " =1+1", "\n=1+1", "\t=1", "\r@SUM(A1)", "  -2", "=1"]) assert.ok(csvCell(value).replace(/^"/, "").startsWith("'"), JSON.stringify(value));
  assert.equal(csvCell("Beamer"), "Beamer");
  assert.equal(csvCell(12), "12");
});

test("ORL-SEC-029: OAuth registrations reject control characters and strip Bidi overrides", () => {
  assert.equal(validRedirect("https://client.example/cb"), true);
  for (const uri of ["https://client.example/c\u0000b", "https://client.example/cb\r\n", "https://client.example/c b", "https://client.example/\tcb"]) assert.equal(validRedirect(uri), false, JSON.stringify(uri));
  const parsed = registrationSchema.parse({ client_name: "Good‮evil\u0000 Client", redirect_uris: ["https://client.example/cb"] });
  assert.equal(parsed.client_name, "Goodevil Client");
  assert.equal(registrationSchema.safeParse({ client_name: "‮‬", redirect_uris: ["https://client.example/cb"] }).success, false);
});

test("ORL-SEC-031: report errors forward only domain messages", () => {
  const original = console.error;
  console.error = () => {};
  try {
    assert.equal(reportErrorMessage(new Error("Bitte ein Haushaltsjahr wählen."), "fallback", "t"), "Bitte ein Haushaltsjahr wählen.");
    let parseError: unknown;
    try { JSON.parse("{bad"); } catch (error) { parseError = error; }
    for (const error of [parseError, new TypeError("x is undefined"), Object.assign(new Error("relation does not exist"), { code: "42P01" }), new Error("ENOENT: no such file, open '/app/uploads/a.pdf'"), new Error("page.pdf: Target page, context or browser has been closed"), Object.assign(new Error("odd"), { name: "PDFParsingError" }), "string"]) {
      assert.equal(reportErrorMessage(error, "fallback", "t"), "fallback", String(error));
    }
  } finally { console.error = original; }
});

test("ORL-SEC-016: zipAsync produces the same archive as zip", async () => {
  const files = [{ name: "a.txt", data: Buffer.from("hello".repeat(1000)) }, { name: "b/c.bin", data: Buffer.alloc(3 * 1024 * 1024, 7) }];
  const asyncZip = await zipAsync(files);
  assert.deepEqual(asyncZip, zip(files));
  assert.deepEqual(unzipOffice(asyncZip).map((file) => [file.name, file.data.length]), [["a.txt", 5000], ["b/c.bin", 3 * 1024 * 1024]]);
});

test("ORL-SEC-016/017: slot limiter caps global and per-key work without waiting", () => {
  const slots = createSlotLimiter({ global: 2, perKey: 1 });
  const first = slots.tryAcquire("u1");
  assert.ok(first);
  assert.equal(slots.tryAcquire("u1"), null, "one per key");
  const second = slots.tryAcquire("u2");
  assert.ok(second);
  assert.equal(slots.tryAcquire("u3"), null, "global cap");
  first!();
  first!(); // releasing twice frees only once
  assert.ok(slots.tryAcquire("u1"));
  assert.equal(slots.tryAcquire("u4"), null);
});

test("ORL-SEC-034: SMTP targets are checked against their resolved addresses", async () => {
  assert.equal(isLinkLocalAddress("169.254.169.254"), true);
  assert.equal(isLinkLocalAddress("fe80::1"), true);
  assert.equal(isLinkLocalAddress("::ffff:169.254.1.1"), true);
  assert.equal(isLinkLocalAddress("10.0.0.5"), false);
  const resolver = (addresses: string[]) => async () => addresses.map((address) => ({ address }));
  // A single-label name resolving publicly (DNS search domain) still needs TLS.
  assert.match(await smtpTargetError("mail", "none", resolver(["93.184.216.34"])) ?? "", /TLS oder STARTTLS/);
  assert.equal(await smtpTargetError("mail", "none", resolver(["10.0.0.5"])), null);
  assert.match(await smtpTargetError("relay.internal", "tls", resolver(["169.254.169.254"])) ?? "", /Link-Local/);
  assert.match(await smtpTargetError("missing.invalid", "starttls", async () => { throw new Error("ENOTFOUND"); }) ?? "", /nicht aufgelöst/);
  assert.equal(await smtpTargetError("smtp.example.org", "starttls", resolver(["93.184.216.34"])), null);
});

test("ORL-SEC-011: certificate names are sanitized before storage", { timeout: 120_000 }, async () => {
  const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = {
    privateKey: forge.pki.privateKeyFromPem(pair.privateKey.export({ type: "pkcs1", format: "pem" }).toString()),
    publicKey: forge.pki.publicKeyFromPem(pair.publicKey.export({ type: "pkcs1", format: "pem" }).toString()),
  };
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 86_400_000);
  const attrs = [{ name: "commonName", value: "Seal\u0000 Test\u0007" }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  const p12 = Buffer.from(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "pass", { algorithm: "3des", count: 2048 })).getBytes(), "binary");
  assert.equal((await inspectP12Isolated(p12, "pass")).subjectCN, "Seal Test");
});
